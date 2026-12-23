import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import Anthropic from "@anthropic-ai/sdk";
import { onDocumentCreated, onDocumentWritten } from "firebase-functions/v2/firestore";
import { HttpsError, onCall, onRequest } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { defineSecret, defineString } from "firebase-functions/params";
import { AskError, handleAsk } from "./luna/ask";
import { handleFindEvents } from "./luna/findEvents";
import { practiceModel } from "./luna/practice";
import { syncBusinessName, syncMembership } from "./members";
import { claudeModel, type Model } from "./luna/run";
import { affectedCustomers, affectedDays, recompute, syncCustomerTotals, syncOrderEntries } from "./ledger";
import { configured, ConnectError, disconnect, finishConnect, handleWebhook, requestNightly, requestSync, startConnect } from "./square/connect";
import { runSquareSync, type SquareConfig } from "./square/sync";
import { disconnectEtsy, etsyConfigured, finishEtsyConnect, handleEtsyWebhook, requestEtsyChecks, requestEtsySync, startEtsyConnect } from "./etsy/connect";
import { runEtsySync, type EtsyConfig } from "./etsy/sync";

initializeApp();
const db = getFirestore();

/** An order was created, changed or removed: keep its income and fee entries in step. */
export const onOrderWritten = onDocumentWritten("businesses/{businessId}/orders/{orderId}", async (event) => {
  const { businessId, orderId } = event.params;
  const before = event.data?.before.data();
  const after = event.data?.after.data();
  await Promise.all([
    syncOrderEntries(db, businessId, orderId, after),
    ...affectedCustomers(before, after).map((id) => syncCustomerTotals(db, businessId, id)),
  ]);
});

/** A ledger entry was created, changed or removed: recompute the totals it feeds. */
export const onTransactionWritten = onDocumentWritten("businesses/{businessId}/transactions/{transactionId}", async (event) => {
  await recompute(db, event.params.businessId, affectedDays(event.data?.before.data(), event.data?.after.data()));
});

/** Someone joined, left or changed role: update the list of businesses the app offers them. */
export const onMemberWritten = onDocumentWritten("businesses/{businessId}/members/{uid}", async (event) => {
  await syncMembership(db, event.params.businessId, event.params.uid, event.data?.after.data());
});

/** A business was renamed: carry the new name to its members' lists. */
export const onBusinessWritten = onDocumentWritten("businesses/{businessId}", async (event) => {
  await syncBusinessName(db, event.params.businessId, event.data?.before.data(), event.data?.after.data());
});

/** The Claude API key. Stored in Secret Manager when deployed; never in the repo or the app. */
const ANTHROPIC_API_KEY = defineSecret("ANTHROPIC_API_KEY");
const inEmulator = process.env.FUNCTIONS_EMULATOR === "true";

function assistantModel(): Model | null {
  let key = "";
  try { key = ANTHROPIC_API_KEY.value(); } catch { /* not configured */ }
  if (key) return claudeModel(new Anthropic({ apiKey: key }));
  // Local emulators without a key get a scripted stand-in, so the chat can be tried for free.
  return inEmulator ? practiceModel() : null;
}

/** The app's "ask the assistant" call. The reply is written to Firestore; this returns when it is finished. */
export const askAssistant = onCall({ secrets: [ANTHROPIC_API_KEY], timeoutSeconds: 180, memory: "512MiB" }, async (request) => {
  try {
    return await handleAsk(db, assistantModel(), { uid: request.auth?.uid, name: request.auth?.token.name as string | undefined }, request.data);
  } catch (error) {
    if (error instanceof AskError) throw new HttpsError(error.code, error.message);
    console.error("askAssistant failed", error);
    throw new HttpsError("internal", "Something went wrong. Try again.");
  }
});

/** "Find events" on the Events page: a web search for places to sell near a zip code or town. Staff and owners. */
export const findEvents = onCall({ secrets: [ANTHROPIC_API_KEY], timeoutSeconds: 300, memory: "512MiB" }, async (request) => {
  try {
    return await handleFindEvents(db, assistantModel(), request.auth?.uid, request.data);
  } catch (error) {
    if (error instanceof AskError) throw new HttpsError(error.code, error.message);
    console.error("findEvents failed", error);
    throw new HttpsError("internal", "Something went wrong. Try again.");
  }
});

// ===================================================================== Square
//
// Settings (not secret) come from functions/.env and functions/.env.<project>.
// Secrets live in Secret Manager; see docs/connectors.md.

const SQUARE_ENVIRONMENT = defineString("SQUARE_ENVIRONMENT", { default: "sandbox" });
const SQUARE_APPLICATION_ID = defineString("SQUARE_APPLICATION_ID", { default: "not-set" });
const SQUARE_API_VERSION = defineString("SQUARE_API_VERSION", { default: "default" });
/** Where people land after connecting, and the exact address Square sends webhooks to. */
const APP_URL = defineString("APP_URL", { default: "http://localhost:5173" });
const SQUARE_WEBHOOK_URL = defineString("SQUARE_WEBHOOK_URL", { default: "http://localhost:5173/api/square/webhook" });
const SQUARE_APPLICATION_SECRET = defineSecret("SQUARE_APPLICATION_SECRET");
const SQUARE_WEBHOOK_SIGNATURE_KEY = defineSecret("SQUARE_WEBHOOK_SIGNATURE_KEY");
/** 32 random bytes, base64: locks every stored platform pass. */
const CONNECTOR_TOKEN_KEY = defineSecret("CONNECTOR_TOKEN_KEY");
const SQUARE_SECRETS = [SQUARE_APPLICATION_SECRET, CONNECTOR_TOKEN_KEY];

const secretValue = (s: ReturnType<typeof defineSecret>) => { try { return s.value() ?? ""; } catch { return ""; } };

function squareConfig(): SquareConfig {
  const appId = SQUARE_APPLICATION_ID.value();
  const version = SQUARE_API_VERSION.value();
  return {
    env: SQUARE_ENVIRONMENT.value() === "production" ? "production" : "sandbox",
    appId: appId === "not-set" ? "" : appId,
    appSecret: secretValue(SQUARE_APPLICATION_SECRET),
    tokenKey: secretValue(CONNECTOR_TOKEN_KEY),
    apiVersion: version === "default" ? undefined : version,
  };
}

async function asCallable<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ConnectError) throw new HttpsError(error.code, error.message);
    console.error("square call failed", error);
    throw new HttpsError("internal", "Something went wrong talking to Square. Try again.");
  }
}

const businessIdOf = (data: unknown) => (data as { businessId?: unknown } | null)?.businessId as string;

/** "Connect Square": returns the Square sign-in page to open. Owners only. */
export const squareConnect = onCall({ secrets: SQUARE_SECRETS }, (request) =>
  asCallable(() => startConnect(db, squareConfig(), businessIdOf(request.data), request.auth?.uid)));

/** Square sends the person back here (via Hosting: /api/square/oauth-callback). */
export const squareOAuthCallback = onRequest({ secrets: SQUARE_SECRETS }, async (req, res) => {
  const next = await finishConnect(db, squareConfig(), APP_URL.value(), req.query as Record<string, unknown>);
  res.redirect(302, next);
});

/** Square's change notifications (via Hosting: /api/square/webhook). */
export const squareWebhook = onRequest({ secrets: [...SQUARE_SECRETS, SQUARE_WEBHOOK_SIGNATURE_KEY] }, async (req, res) => {
  if (req.method !== "POST") { res.status(405).end(); return; }
  const status = await handleWebhook(db, squareConfig(), secretValue(SQUARE_WEBHOOK_SIGNATURE_KEY), SQUARE_WEBHOOK_URL.value(),
    req.get("x-square-hmacsha256-signature") ?? undefined, req.rawBody?.toString("utf8") ?? "");
  res.status(status).end();
});

/** "Sync now". Owners and staff. */
export const squareSyncNow = onCall((request) =>
  asCallable(() => requestSync(db, businessIdOf(request.data), request.auth?.uid)));

/** "Disconnect". Owners only. Imported data stays. */
export const squareDisconnect = onCall({ secrets: SQUARE_SECRETS }, (request) =>
  asCallable(() => disconnect(db, squareConfig(), businessIdOf(request.data), request.auth?.uid)));

// ======================================================================= Etsy
//
// All three Etsy values are secrets, as the owner asked (the keystring is the
// app's public id, but it is kept with the others). See docs/connectors.md.

const ETSY_KEYSTRING = defineSecret("ETSY_KEYSTRING");
const ETSY_SHARED_SECRET = defineSecret("ETSY_SHARED_SECRET");
/** The webhook subscription's signing secret ("whsec_…"), from Etsy's webhook portal. */
const ETSY_WEBHOOK_SECRET = defineSecret("ETSY_WEBHOOK_SECRET");
const ETSY_SECRETS = [ETSY_KEYSTRING, ETSY_SHARED_SECRET, CONNECTOR_TOKEN_KEY];

function etsyConfig(): EtsyConfig {
  return {
    keystring: secretValue(ETSY_KEYSTRING).trim(),
    sharedSecret: secretValue(ETSY_SHARED_SECRET).trim(),
    tokenKey: secretValue(CONNECTOR_TOKEN_KEY),
    redirectUri: `${APP_URL.value().replace(/\/$/, "")}/api/etsy/oauth-callback`,
  };
}

/** "Connect Etsy": returns Etsy's approval page. Owners only. */
export const etsyConnect = onCall({ secrets: ETSY_SECRETS }, (request) =>
  asCallable(() => startEtsyConnect(db, etsyConfig(), businessIdOf(request.data), request.auth?.uid)));

/** Etsy sends the person back here (via Hosting: /api/etsy/oauth-callback). */
export const etsyOAuthCallback = onRequest({ secrets: ETSY_SECRETS }, async (req, res) => {
  res.redirect(302, await finishEtsyConnect(db, etsyConfig(), APP_URL.value(), req.query as Record<string, unknown>));
});

/** Etsy's order notifications (via Hosting: /api/etsy/webhook). */
export const etsyWebhook = onRequest({ secrets: [ETSY_WEBHOOK_SECRET] }, async (req, res) => {
  if (req.method !== "POST") { res.status(405).end(); return; }
  const status = await handleEtsyWebhook(db, secretValue(ETSY_WEBHOOK_SECRET).trim(), {
    id: req.get("webhook-id") ?? undefined, timestamp: req.get("webhook-timestamp") ?? undefined, signature: req.get("webhook-signature") ?? undefined,
  }, req.rawBody?.toString("utf8") ?? "");
  if (status === 401) console.warn("etsy webhook refused: signature did not match");
  res.status(status).end();
});

export const etsySyncNow = onCall((request) => asCallable(() => requestEtsySync(db, businessIdOf(request.data), request.auth?.uid)));
export const etsyDisconnect = onCall((request) => asCallable(() => disconnectEtsy(db, businessIdOf(request.data), request.auth?.uid)));

/** Safety net behind the webhook. */
export const etsyChecks = onSchedule({ schedule: "every 3 hours", timeZone: "America/Los_Angeles" }, async () => {
  const n = await requestEtsyChecks(db);
  console.log(`etsy check requested for ${n} shop(s)`);
});

// ================================================================ every sync

/** Every sync, whatever asked for it and for whichever platform, runs here. */
export const onSyncRequested = onDocumentCreated({ document: "syncRequests/{requestId}", secrets: [...SQUARE_SECRETS, ETSY_KEYSTRING, ETSY_SHARED_SECRET], timeoutSeconds: 540, memory: "512MiB" }, async (event) => {
  const request = event.data?.data();
  try {
    if (typeof request?.businessId !== "string") return;
    const reason = String(request.reason ?? "");
    if (request.provider === "square") {
      const cfg = squareConfig();
      if (configured(cfg)) await runSquareSync(db, request.businessId, cfg, reason);
      else console.warn("square sync requested but Square is not set up on this server");
    } else if (request.provider === "etsy") {
      const cfg = etsyConfig();
      if (etsyConfigured(cfg)) await runEtsySync(db, request.businessId, cfg, reason);
      else console.warn("etsy sync requested but Etsy is not set up on this server");
    }
  } finally {
    await event.data?.ref.delete();
  }
});

/** Nightly safety net, in case a webhook went astray. */
export const squareNightly = onSchedule({ schedule: "every day 03:17", timeZone: "America/Los_Angeles" }, async () => {
  const n = await requestNightly(db);
  console.log(`nightly square sync requested for ${n} business(es)`);
});
