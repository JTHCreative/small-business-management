/**
 * What every connector shares: careful saving of synced documents, respect for
 * fields a person set by hand, and one sync per business at a time with a
 * record of each run. Square and Etsy both use these.
 */
import { FieldValue, Timestamp, type DocumentData, type DocumentReference, type Firestore } from "firebase-admin/firestore";
import { summarizeItems } from "@sbm/schema";

export type Item = { id: string; data: Record<string, unknown> };

/** A run that has not finished after this long is assumed to have died. */
const LEASE_MS = 9 * 60 * 1000;

/**
 * Creates or updates synced documents. Audit "created" fields are set only on
 * documents that are new; fields a person added (a reorder point, notes) stay.
 * `handSet` names fields a person chose on an existing document, which the
 * sync then leaves alone.
 */
export async function upsert(db: Firestore, collection: string, items: Item[], now: Timestamp, actor: string, handSet?: (existing: DocumentData) => string[]): Promise<number> {
  let written = 0;
  for (let i = 0; i < items.length; i += 300) {
    const chunk = items.slice(i, i + 300);
    const refs = chunk.map((it) => db.doc(`${collection}/${it.id}`));
    const snaps = refs.length ? await db.getAll(...refs) : [];
    const batch = db.batch();
    chunk.forEach((it, j) => {
      const stamp = { updatedAt: now, updatedBy: actor, syncedAt: now };
      const created = snaps[j].exists ? {} : { createdAt: now, createdBy: actor };
      const data = { ...it.data };
      if (snaps[j].exists && handSet) for (const k of handSet(snaps[j].data()!)) delete data[k];
      batch.set(refs[j], { ...data, ...stamp, ...created }, { merge: true });
    });
    await batch.commit();
    written += chunk.length;
  }
  return written;
}

/** Which platform-owned order fields a person has taken over. */
export function handSetOrderFields(existing: DocumentData): string[] {
  return [
    ...(existing.statusSetByHand === true ? ["status"] : []),
    ...(existing.clientSetByHand === true ? ["customerId", "customerName"] : []),
  ];
}

/** Removes order lines from this source that are no longer on the order. */
export async function pruneLines(db: Firestore, orderPath: string, keep: Set<string>, source: string): Promise<void> {
  const existing = await db.collection(`${orderPath}/lines`).where("source", "==", source).get();
  const stale = existing.docs.filter((d) => !keep.has(d.id));
  if (!stale.length) return;
  const batch = db.batch();
  stale.forEach((d) => batch.delete(d.ref));
  await batch.commit();
}

/**
 * Fills in the item summary (quantity, items, filter keys) on orders saved
 * before it existed, from their lines. Runs once per connection: `flagRef`
 * remembers it is done. Orders that already have a summary are left alone.
 */
export async function backfillOrderItems(db: Firestore, businessId: string, flagRef: DocumentReference): Promise<number> {
  if ((await flagRef.get()).get("itemsBackfilled") === true) return 0;
  const orders = await db.collection(`businesses/${businessId}/orders`).select("itemCount").get();
  const missing = orders.docs.filter((d) => d.get("itemCount") === undefined);
  let done = 0;
  for (let i = 0; i < missing.length; i += 200) {
    const chunk = missing.slice(i, i + 200);
    const lines = await Promise.all(chunk.map((d) => d.ref.collection("lines").get()));
    const batch = db.batch();
    chunk.forEach((d, j) => {
      const summary = summarizeItems(lines[j].docs.map((l) => ({ name: String(l.get("name") ?? "Item"), quantity: Number(l.get("quantity") ?? 1), variantId: l.get("variantId") as string | undefined })));
      batch.update(d.ref, summary);
    });
    await batch.commit();
    done += chunk.length;
  }
  await flagRef.set({ itemsBackfilled: true }, { merge: true });
  return done;
}

/** Orders a person handed back to the platform: read again even if unchanged there. Returns their platform ids. */
export async function handedBackOrders(db: Firestore, businessId: string, source: string) {
  const snap = await db.collection(`businesses/${businessId}/orders`).where("refetch", "==", true).get();
  const docs = snap.docs.filter((d) => d.get("source") === source);
  return {
    ids: docs.map((d) => d.get("externalId") as string | undefined).filter((id): id is string => Boolean(id)),
    async clear() {
      if (!docs.length) return;
      const batch = db.batch();
      docs.forEach((d) => batch.update(d.ref, { refetch: FieldValue.delete() }));
      await batch.commit();
    },
  };
}

// ------------------------------------------------------------------ runs

export type SyncOutcome<C> = { ran: boolean; status?: "succeeded" | "failed"; counts?: C; error?: string };

export type RunSpec<T, C> = {
  db: Firestore;
  businessId: string;
  provider: string;
  tokenRef: DocumentReference;
  connectionRef: DocumentReference;
  reason: string;
  now: () => Date;
  /** The sync itself. May return extra fields for the run record (never secrets or personal data). */
  work(stored: T, now: Date): Promise<{ counts: C; record?: Record<string, unknown> }>;
  /** True when the platform no longer accepts the stored pass. */
  unauthorized(e: unknown): boolean;
  expiredMessage: string;
};

/**
 * Runs a sync unless one is already running for this business; in that case
 * it asks the running one to go round once more, so no change is missed.
 */
export async function runConnectorSync<T extends { syncLeaseUntil?: Timestamp; rerun?: boolean }, C>(spec: RunSpec<T, C>): Promise<SyncOutcome<C>> {
  const { db, tokenRef, now } = spec;
  const claim = async (): Promise<T | null> => db.runTransaction(async (tx) => {
    const snap = await tx.get(tokenRef);
    if (!snap.exists) return null;
    const t = snap.data() as T;
    if (t.syncLeaseUntil && t.syncLeaseUntil.toMillis() > now().getTime()) {
      tx.update(tokenRef, { rerun: true });
      return null;
    }
    tx.update(tokenRef, { syncLeaseUntil: Timestamp.fromMillis(now().getTime() + LEASE_MS), rerun: false });
    return t;
  });

  let stored = await claim();
  if (!stored) return { ran: false };
  let outcome: SyncOutcome<C> = { ran: true };
  try {
    for (let round = 0; round < 3; round++) {
      outcome = await oneRun(spec, stored, now());
      const after = (await tokenRef.get()).data() as T | undefined;
      if (!after?.rerun || outcome.status === "failed") break;
      await tokenRef.update({ rerun: false });
      stored = after;
    }
  } finally {
    await tokenRef.update({ syncLeaseUntil: FieldValue.delete() }).catch(() => { /* disconnected meanwhile */ });
  }
  return outcome;
}

async function oneRun<T, C>(spec: RunSpec<T, C>, stored: T, now: Date): Promise<SyncOutcome<C>> {
  const { db, businessId, provider } = spec;
  const runRef = db.collection(`businesses/${businessId}/syncRuns`).doc();
  await runRef.set({ provider, status: "running", startedAt: Timestamp.fromDate(now), reason: spec.reason });
  try {
    const { counts, record } = await spec.work(stored, now);
    const finishedAt = Timestamp.now();
    await runRef.update({ status: "succeeded", finishedAt, counts, ...(record ?? {}) });
    await spec.connectionRef.set({ status: "connected", lastSyncAt: finishedAt, lastError: FieldValue.delete(), updatedAt: finishedAt }, { merge: true });
    return { ran: true, status: "succeeded", counts };
  } catch (e) {
    const expired = spec.unauthorized(e);
    const message = expired ? spec.expiredMessage : `Sync failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 500);
    console.error(`${provider} sync failed`, businessId, e);
    const finishedAt = Timestamp.now();
    await runRef.update({ status: "failed", finishedAt, errors: [message] });
    await spec.connectionRef.set({ status: expired ? "expired" : "error", lastError: message, updatedAt: finishedAt }, { merge: true });
    return { ran: true, status: "failed", error: message };
  }
}
