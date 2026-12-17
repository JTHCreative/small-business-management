/**
 * Connecting a business to Etsy (OAuth 2.0 with PKCE), disconnecting it, the
 * order webhook, and the regular check. Plain functions over (db, config).
 *
 * Server-only collections: oauthStates (shared with Square), etsyShops/{shopId}
 * (which business a shop feeds), syncRequests, businesses/{b}/tokens/etsy and
 * businesses/{b}/connectorSettings/etsy.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
import { ConnectError, requireRole } from "../square/connect";
import { open, randomState, seal } from "../square/crypto";
import { ETSY_CONNECT, ETSY_SCOPES, etsyClient, etsyToken, pkcePair, userIdOf } from "./api";
import { etsyConnectionPath, etsySettingsPath, etsyShopPath, etsyTokenPath, sealedEtsyToken, type EtsyConfig } from "./sync";

const STATE_TTL_MS = 15 * 60 * 1000;

export const etsyConfigured = (cfg: EtsyConfig) => Boolean(cfg.keystring && cfg.sharedSecret && cfg.tokenKey);

export async function startEtsyConnect(db: Firestore, cfg: EtsyConfig, businessId: string, uid: string | undefined): Promise<{ url: string }> {
  await requireRole(db, businessId, uid, ["owner"]);
  if (!etsyConfigured(cfg)) throw new ConnectError("failed-precondition", "Etsy isn't set up on this server yet.");
  const state = randomState();
  const { verifier, challenge } = pkcePair();
  await db.doc(`oauthStates/${state}`).set({
    provider: "etsy", businessId, uid, verifier: seal(verifier, cfg.tokenKey),
    createdAt: FieldValue.serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + STATE_TTL_MS),
  });
  const url = new URL(ETSY_CONNECT);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", cfg.keystring);
  url.searchParams.set("redirect_uri", cfg.redirectUri);
  url.searchParams.set("scope", ETSY_SCOPES.join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return { url: url.toString() };
}

/** Etsy sends the person back with a one-time code. Returns where to send the browser next. */
export async function finishEtsyConnect(db: Firestore, cfg: EtsyConfig, appUrl: string, query: Record<string, unknown>): Promise<string> {
  const back = (result: string) => `${appUrl.replace(/\/$/, "")}/connections?etsy=${encodeURIComponent(result)}`;
  const state = typeof query.state === "string" ? query.state : "";
  if (!/^[\w-]{20,64}$/.test(state)) return back("invalid");
  const stateRef = db.doc(`oauthStates/${state}`);
  const saved = await db.runTransaction(async (tx) => {
    const snap = await tx.get(stateRef);
    if (snap.exists) tx.delete(stateRef);
    return snap.exists ? snap.data()! : null;
  });
  if (!saved || saved.provider !== "etsy" || (saved.expiresAt as Timestamp).toMillis() < Date.now()) return back("expired");
  if (query.error) return back(query.error === "access_denied" ? "declined" : "failed");
  const code = typeof query.code === "string" ? query.code : "";
  if (!code) return back("failed");

  const businessId = saved.businessId as string;
  try {
    await requireRole(db, businessId, saved.uid as string, ["owner"]);
    const token = await etsyToken({
      grant_type: "authorization_code", client_id: cfg.keystring, redirect_uri: cfg.redirectUri, code, code_verifier: open(saved.verifier as string, cfg.tokenKey),
    }, cfg.fetch);
    const userId = userIdOf(token.access_token);
    const shops = await etsyClient(cfg, token.access_token, cfg.fetch).get<{ shop_id?: number; shop_name?: string; results?: { shop_id: number; shop_name?: string }[] }>(`/v3/application/users/${userId}/shops`);
    const shop = shops.shop_id ? shops : shops.results?.[0];
    if (!shop?.shop_id) return back("no-shop");
    const shopId = String(shop.shop_id);

    const taken = await db.doc(etsyShopPath(shopId)).get();
    if (taken.exists && taken.get("businessId") !== businessId) return back("in-use");

    const now = FieldValue.serverTimestamp();
    const batch = db.batch();
    batch.set(db.doc(etsyTokenPath(businessId)), { ...sealedEtsyToken(token, cfg.tokenKey), shopId, userId, connectedBy: saved.uid, connectedAt: now });
    batch.set(db.doc(etsyShopPath(shopId)), { businessId, updatedAt: now });
    batch.set(db.doc(etsyConnectionPath(businessId)), {
      status: "connected", ...(shop.shop_name ? { accountLabel: shop.shop_name.slice(0, 200) } : {}), scopes: ETSY_SCOPES, updatedAt: now,
    }, { merge: true });
    // Look first by default: importing is switched on only after the in-person rule is agreed.
    batch.set(db.doc(etsySettingsPath(businessId)), { updatedAt: now }, { merge: true });
    batch.set(db.collection("syncRequests").doc(), { provider: "etsy", businessId, reason: "connected", createdAt: now });
    await batch.commit();
    return back("connected");
  } catch (e) {
    console.error("etsy connect failed", businessId, e);
    return back("failed");
  }
}

/**
 * Etsy has no "cancel this pass" call; disconnecting forgets the pass here.
 * The shop owner can also remove the app in their Etsy account settings.
 */
export async function forgetEtsy(db: Firestore, businessId: string): Promise<void> {
  const token = await db.doc(etsyTokenPath(businessId)).get();
  const batch = db.batch();
  const shopId = token.get("shopId") as string | undefined;
  if (shopId) batch.delete(db.doc(etsyShopPath(shopId)));
  batch.delete(db.doc(etsyTokenPath(businessId)));
  batch.set(db.doc(etsyConnectionPath(businessId)), { status: "disconnected", lastError: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  await batch.commit();
}

export async function disconnectEtsy(db: Firestore, businessId: string, uid: string | undefined): Promise<void> {
  await requireRole(db, businessId, uid, ["owner"]);
  await forgetEtsy(db, businessId);
}

export async function requestEtsySync(db: Firestore, businessId: string, uid: string | undefined): Promise<void> {
  await requireRole(db, businessId, uid, ["owner", "staff"]);
  if (!(await db.doc(etsyTokenPath(businessId)).get()).exists) throw new ConnectError("failed-precondition", "Etsy isn't connected.");
  await db.collection("syncRequests").add({ provider: "etsy", businessId, reason: "manual", createdAt: FieldValue.serverTimestamp() });
}

// ------------------------------------------------------------------ webhook

/**
 * Etsy signs webhooks the "Standard Webhooks" way: HMAC-SHA256 of
 * "<webhook-id>.<webhook-timestamp>.<raw body>" with the subscription's secret
 * ("whsec_" + base64), sent as "v1,<base64>" in webhook-signature (several may
 * be listed, space-separated). Deliveries older than 5 minutes are refused.
 */
export function etsySignatureValid(headers: { id?: string; timestamp?: string; signature?: string }, rawBody: string, secret: string, nowMs = Date.now()): boolean {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature || !secret) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowMs / 1000 - ts) > 5 * 60) return false;
  const key = secret.startsWith("whsec_") ? Buffer.from(secret.slice(6), "base64") : Buffer.from(secret, "utf8");
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`).digest();
  return signature.split(" ").some((part) => {
    const [version, value] = part.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

const ORDER_EVENTS = new Set(["order.paid", "order.shipped", "order.delivered", "order.canceled"]);

/** Returns the HTTP status to answer with. */
export async function handleEtsyWebhook(db: Firestore, secret: string, headers: { id?: string; timestamp?: string; signature?: string }, rawBody: string): Promise<number> {
  if (!etsySignatureValid(headers, rawBody, secret)) return 401;
  let event: { event_type?: string; type?: string; shop_id?: number | string; resource_url?: string; data?: { shop_id?: number | string } };
  try { event = JSON.parse(rawBody); } catch { return 400; }
  const type = event.event_type ?? event.type ?? "";
  // The shop can arrive as a field or only inside the resource address (.../shops/<id>/receipts/<id>).
  const shopId = String(event.shop_id ?? event.data?.shop_id ?? (event.resource_url ?? "").match(/shops\/(\d+)/)?.[1] ?? "");
  if (!shopId) return 200;
  const link = await db.doc(etsyShopPath(shopId)).get();
  if (!link.exists) return 200;
  if (ORDER_EVENTS.has(type)) {
    await db.collection("syncRequests").add({ provider: "etsy", businessId: link.get("businessId"), reason: type, createdAt: FieldValue.serverTimestamp() });
  }
  return 200;
}

/** The regular check: one request per connected shop, in case a webhook went astray. */
export async function requestEtsyChecks(db: Firestore): Promise<number> {
  const shops = await db.collection("etsyShops").get();
  const batch = db.batch();
  shops.docs.forEach((d) => batch.set(db.collection("syncRequests").doc(), {
    provider: "etsy", businessId: d.get("businessId"), reason: "scheduled", createdAt: FieldValue.serverTimestamp(),
  }));
  if (shops.size) await batch.commit();
  return shops.size;
}
