/**
 * Connecting a business to Square (OAuth), disconnecting it, and Square's
 * webhooks. Written as plain functions over (db, config) so tests can drive
 * them without HTTP.
 *
 * Collections used here, all closed to the app by the security rules:
 *   oauthStates/{state}             one-time "who asked to connect", 15 minutes
 *   squareMerchants/{merchantId}    which business a Square account belongs to
 *   syncRequests/{id}               work for onSyncRequested
 *   businesses/{b}/tokens/square    the locked access pass and sync bookkeeping
 */
import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
import { obtainToken, revokeToken, SQUARE_SCOPES, squareBase, squareClient, type SquareEnv } from "./api";
import { open, randomState, squareSignatureValid } from "./crypto";
import { connectionPath, merchantPath, sealedToken, tokenPath, type SquareConfig } from "./sync";

const STATE_TTL_MS = 15 * 60 * 1000;

export class ConnectError extends Error {
  constructor(readonly code: "unauthenticated" | "permission-denied" | "failed-precondition" | "invalid-argument", message: string) {
    super(message);
  }
}

async function roleOf(db: Firestore, businessId: string, uid: string | undefined): Promise<string | undefined> {
  if (!uid) throw new ConnectError("unauthenticated", "Sign in first.");
  if (typeof businessId !== "string" || !/^[\w-]{1,100}$/.test(businessId)) throw new ConnectError("invalid-argument", "Unknown business.");
  return (await db.doc(`businesses/${businessId}/members/${uid}`).get()).get("role") as string | undefined;
}

export async function requireRole(db: Firestore, businessId: string, uid: string | undefined, roles: string[]): Promise<void> {
  const role = await roleOf(db, businessId, uid);
  if (!role || !roles.includes(role)) {
    throw new ConnectError("permission-denied", roles.length === 1 ? "Only an owner can do this." : "Only owners and staff can do this.");
  }
}

export function configured(cfg: SquareConfig): boolean {
  return Boolean(cfg.appId && cfg.appSecret && cfg.tokenKey);
}

/** Step 1: the owner presses "Connect Square". Returns the Square page to send them to. */
export async function startConnect(db: Firestore, cfg: SquareConfig, businessId: string, uid: string | undefined): Promise<{ url: string }> {
  await requireRole(db, businessId, uid, ["owner"]);
  if (!configured(cfg)) throw new ConnectError("failed-precondition", "Square isn't set up on this server yet.");
  const state = randomState();
  await db.doc(`oauthStates/${state}`).set({
    provider: "square", businessId, uid, createdAt: FieldValue.serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + STATE_TTL_MS),
  });
  const url = new URL(`${squareBase(cfg.env)}/oauth2/authorize`);
  url.searchParams.set("client_id", cfg.appId);
  url.searchParams.set("scope", SQUARE_SCOPES.join(" "));
  url.searchParams.set("session", "false");
  url.searchParams.set("state", state);
  return { url: url.toString() };
}

/**
 * Step 2: Square sends the person back with a one-time code. Returns where to
 * send the browser next: the Connections page, saying what happened.
 */
export async function finishConnect(db: Firestore, cfg: SquareConfig, appUrl: string, query: Record<string, unknown>): Promise<string> {
  const back = (result: string) => `${appUrl.replace(/\/$/, "")}/connections?square=${encodeURIComponent(result)}`;
  const state = typeof query.state === "string" ? query.state : "";
  if (!/^[\w-]{20,64}$/.test(state)) return back("invalid");

  // The state is used once, whatever happens next.
  const stateRef = db.doc(`oauthStates/${state}`);
  const saved = await db.runTransaction(async (tx) => {
    const snap = await tx.get(stateRef);
    if (snap.exists) tx.delete(stateRef);
    return snap.exists ? snap.data()! : null;
  });
  if (!saved || saved.provider !== "square" || (saved.expiresAt as Timestamp).toMillis() < Date.now()) return back("expired");
  if (query.error) return back(query.error === "access_denied" ? "declined" : "failed");
  const code = typeof query.code === "string" ? query.code : "";
  if (!code) return back("failed");

  const businessId = saved.businessId as string;
  try {
    // Still an owner? Someone could have been removed in the 15 minutes.
    await requireRole(db, businessId, saved.uid as string, ["owner"]);
    const token = await obtainToken(cfg.env, { client_id: cfg.appId, client_secret: cfg.appSecret, code, grant_type: "authorization_code" }, cfg.fetch);
    const merchantId = token.merchant_id ?? "";
    if (!merchantId) return back("failed");

    const taken = await db.doc(merchantPath(merchantId)).get();
    if (taken.exists && taken.get("businessId") !== businessId) {
      await revokeToken(cfg.env, cfg.appId, cfg.appSecret, token.access_token, cfg.fetch).catch(() => undefined);
      return back("in-use");
    }

    let label: string | undefined;
    try {
      const sq = squareClient(cfg.env, token.access_token, cfg.fetch, cfg.apiVersion);
      const m = await sq.get<{ merchant?: { business_name?: string } }>(`/v2/merchants/${merchantId}`);
      label = m.merchant?.business_name?.slice(0, 200);
    } catch { /* the name is only a label */ }

    const now = FieldValue.serverTimestamp();
    const batch = db.batch();
    batch.set(db.doc(tokenPath(businessId)), { ...sealedToken(token, cfg.tokenKey), merchantId, environment: cfg.env, connectedBy: saved.uid, connectedAt: now });
    batch.set(db.doc(merchantPath(merchantId)), { businessId, environment: cfg.env, updatedAt: now });
    batch.set(db.doc(connectionPath(businessId)), {
      status: "connected", ...(label ? { accountLabel: label } : {}), scopes: SQUARE_SCOPES, updatedAt: now,
    }, { merge: true });
    batch.set(db.collection("syncRequests").doc(), { provider: "square", businessId, reason: "connected", createdAt: now });
    await batch.commit();
    return back("connected");
  } catch (e) {
    console.error("square connect failed", businessId, e);
    return back("failed");
  }
}

/** The owner presses "Disconnect". Data already imported stays. */
export async function disconnect(db: Firestore, cfg: SquareConfig, businessId: string, uid: string | undefined): Promise<void> {
  await requireRole(db, businessId, uid, ["owner"]);
  await forget(db, cfg, businessId, true);
}

/** Removes the pass and the merchant link; optionally tells Square to cancel the pass too. */
export async function forget(db: Firestore, cfg: SquareConfig, businessId: string, revoke: boolean): Promise<void> {
  const tokenSnap = await db.doc(tokenPath(businessId)).get();
  if (revoke && tokenSnap.exists && configured(cfg)) {
    const env = (tokenSnap.get("environment") as SquareEnv | undefined) ?? cfg.env;
    try {
      await revokeToken(env, cfg.appId, cfg.appSecret, open(tokenSnap.get("accessToken") as string, cfg.tokenKey), cfg.fetch);
    } catch (e) {
      console.warn("square revoke failed; removing the stored pass anyway", businessId, e);
    }
  }
  const batch = db.batch();
  const merchantId = tokenSnap.get("merchantId") as string | undefined;
  if (merchantId) batch.delete(db.doc(merchantPath(merchantId)));
  batch.delete(db.doc(tokenPath(businessId)));
  batch.set(db.doc(connectionPath(businessId)), { status: "disconnected", lastError: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  await batch.commit();
}

/** "Sync now": owners and staff. */
export async function requestSync(db: Firestore, businessId: string, uid: string | undefined): Promise<void> {
  await requireRole(db, businessId, uid, ["owner", "staff"]);
  if (!(await db.doc(tokenPath(businessId)).get()).exists) throw new ConnectError("failed-precondition", "Square isn't connected.");
  await db.collection("syncRequests").add({ provider: "square", businessId, reason: "manual", createdAt: FieldValue.serverTimestamp() });
}

/** Events that mean "something worth fetching changed". */
const SYNC_EVENTS = new Set(["order.created", "order.updated", "order.fulfillment.updated", "inventory.count.updated", "catalog.version.updated", "payment.updated", "refund.created", "refund.updated"]);

/**
 * Square's webhook. Returns the HTTP status to answer with. Anything that is
 * not correctly signed is refused before it is read.
 */
export async function handleWebhook(db: Firestore, cfg: SquareConfig, signatureKey: string, notificationUrl: string, signature: string | undefined, rawBody: string): Promise<number> {
  if (!squareSignatureValid(signature, notificationUrl, rawBody, signatureKey)) return 401;
  let event: { type?: string; merchant_id?: string };
  try { event = JSON.parse(rawBody); } catch { return 400; }
  const merchantId = event.merchant_id;
  if (!merchantId) return 200;
  const link = await db.doc(merchantPath(merchantId)).get();
  if (!link.exists) return 200; // not (or no longer) connected: nothing to do
  const businessId = link.get("businessId") as string;
  if (event.type === "oauth.authorization.revoked") {
    await forget(db, cfg, businessId, false);
    return 200;
  }
  if (event.type && SYNC_EVENTS.has(event.type)) {
    await db.collection("syncRequests").add({ provider: "square", businessId, reason: event.type, createdAt: FieldValue.serverTimestamp() });
  }
  return 200;
}

/** Nightly: one request per connected business, to catch anything a webhook missed. */
export async function requestNightly(db: Firestore): Promise<number> {
  const links = await db.collection("squareMerchants").get();
  const batch = db.batch();
  links.docs.forEach((d) => batch.set(db.collection("syncRequests").doc(), {
    provider: "square", businessId: d.get("businessId"), reason: "nightly", createdAt: FieldValue.serverTimestamp(),
  }));
  if (links.size) await batch.commit();
  return links.size;
}
