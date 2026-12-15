import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { onDocumentWritten } from "firebase-functions/v2/firestore";
import { affectedDays, recompute, syncOrderEntries } from "./ledger";

initializeApp();
const db = getFirestore();

/** An order was created, changed or removed: keep its income and fee entries in step. */
export const onOrderWritten = onDocumentWritten("businesses/{businessId}/orders/{orderId}", async (event) => {
  const { businessId, orderId } = event.params;
  await syncOrderEntries(db, businessId, orderId, event.data?.after.data());
});

/** A ledger entry was created, changed or removed: recompute the totals it feeds. */
export const onTransactionWritten = onDocumentWritten("businesses/{businessId}/transactions/{transactionId}", async (event) => {
  await recompute(db, event.params.businessId, affectedDays(event.data?.before.data(), event.data?.after.data()));
});
