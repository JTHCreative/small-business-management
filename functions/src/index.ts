import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import Anthropic from "@anthropic-ai/sdk";
import { onDocumentWritten } from "firebase-functions/v2/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import { AskError, handleAsk } from "./luna/ask";
import { practiceModel } from "./luna/practice";
import { syncBusinessName, syncMembership } from "./members";
import { claudeModel, type Model } from "./luna/run";
import { affectedCustomers, affectedDays, recompute, syncCustomerTotals, syncOrderEntries } from "./ledger";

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
