/**
 * Pulls a business's Square data into Firestore. Read-only towards Square.
 *
 * Every run: locations, the full catalogue (items no longer in Square are
 * archived here, never deleted), stock counts, and orders updated since the
 * last run (with a 3-day overlap, because Square fills in card fees a little
 * after the sale). Orders feed Money through the existing ledger functions.
 */
import { FieldValue, Timestamp, type DocumentData, type DocumentReference, type Firestore } from "firebase-admin/firestore";
import { allPages, obtainToken, squareClient, SquareError, type Fetch, type SquareClient, type SquareEnv } from "./api";
import { open, seal } from "./crypto";
import {
  buyerId, hasName, isReturnOnly, mapCatalog, mapCount, mapCustomer, mapLocation, mapOrder, returnSources, sqId,
  type SqCatalogObject, type SqCustomer, type SqInventoryCount, type SqLocation, type SqOrder, type SqPayment,
} from "./map";

export const SQUARE_ACTOR = "system:square";
/** How far back the first sync reaches for orders. */
export const FIRST_IMPORT_DAYS = 365;
const OVERLAP_MS = 3 * 24 * 3600 * 1000;
/** A run that has not finished after this long is assumed to have died. */
const LEASE_MS = 9 * 60 * 1000;
/** Refresh the access pass when it has less than this left (Square's last 30 days). */
const REFRESH_WITHIN_MS = 7 * 24 * 3600 * 1000;

export type SquareConfig = {
  env: SquareEnv;
  appId: string;
  appSecret: string;
  tokenKey: string;
  apiVersion?: string;
  fetch?: Fetch;
};

export const tokenPath = (b: string) => `businesses/${b}/tokens/square`;
export const connectionPath = (b: string) => `businesses/${b}/connections/square`;
export const merchantPath = (merchantId: string) => `squareMerchants/${merchantId}`;

// ------------------------------------------------------------------ access pass

type StoredToken = {
  accessToken: string; // sealed
  refreshToken?: string; // sealed
  expiresAt?: Timestamp;
  merchantId: string;
  ordersCursor?: string;
  syncLeaseUntil?: Timestamp;
  rerun?: boolean;
};

/** Saves a fresh pass from Square, locked. */
export function sealedToken(t: { access_token: string; refresh_token?: string; expires_at?: string }, key: string) {
  return {
    accessToken: seal(t.access_token, key),
    ...(t.refresh_token ? { refreshToken: seal(t.refresh_token, key) } : {}),
    ...(t.expires_at ? { expiresAt: Timestamp.fromDate(new Date(t.expires_at)) } : {}),
  };
}

async function accessToken(db: Firestore, businessId: string, cfg: SquareConfig, stored: StoredToken, now: Date): Promise<string> {
  const left = stored.expiresAt ? stored.expiresAt.toMillis() - now.getTime() : Infinity;
  if (left > REFRESH_WITHIN_MS || !stored.refreshToken) return open(stored.accessToken, cfg.tokenKey);
  const fresh = await obtainToken(cfg.env, {
    client_id: cfg.appId, client_secret: cfg.appSecret, grant_type: "refresh_token", refresh_token: open(stored.refreshToken, cfg.tokenKey),
  }, cfg.fetch);
  await db.doc(tokenPath(businessId)).update({ ...sealedToken(fresh, cfg.tokenKey), refreshedAt: FieldValue.serverTimestamp() });
  return fresh.access_token;
}

// ------------------------------------------------------------------ writing

type Item = { id: string; data: Record<string, unknown> };

/**
 * Creates or updates synced documents. Audit "created" fields are set only on
 * documents that are new; fields a person added (a reorder point, notes) stay.
 * `handSet` names fields a person chose on an existing document, which the
 * sync then leaves alone.
 */
async function upsert(db: Firestore, collection: string, items: Item[], now: Timestamp, handSet?: (existing: DocumentData) => string[]): Promise<number> {
  let written = 0;
  for (let i = 0; i < items.length; i += 300) {
    const chunk = items.slice(i, i + 300);
    const refs = chunk.map((it) => db.doc(`${collection}/${it.id}`));
    const snaps = refs.length ? await db.getAll(...refs) : [];
    const batch = db.batch();
    chunk.forEach((it, j) => {
      const stamp = { updatedAt: now, updatedBy: SQUARE_ACTOR, syncedAt: now };
      const created = snaps[j].exists ? {} : { createdAt: now, createdBy: SQUARE_ACTOR };
      const data = { ...it.data };
      if (snaps[j].exists && handSet) for (const k of handSet(snaps[j].data()!)) delete data[k];
      batch.set(refs[j], { ...data, ...stamp, ...created }, { merge: true });
    });
    await batch.commit();
    written += chunk.length;
  }
  return written;
}

/** Which Square-owned order fields a person has taken over. */
export function handSetOrderFields(existing: DocumentData): string[] {
  return [
    ...(existing.statusSetByHand === true ? ["status"] : []),
    ...(existing.clientSetByHand === true ? ["customerId", "customerName"] : []),
  ];
}

/** Removes order lines that are no longer on the order in Square. */
async function pruneLines(db: Firestore, orderPath: string, keep: Set<string>): Promise<void> {
  const existing = await db.collection(`${orderPath}/lines`).where("source", "==", "square").get();
  const stale = existing.docs.filter((d) => !keep.has(d.id));
  if (!stale.length) return;
  const batch = db.batch();
  stale.forEach((d) => batch.delete(d.ref));
  await batch.commit();
}

// ------------------------------------------------------------------ fetching

async function fetchLocations(sq: SquareClient): Promise<SqLocation[]> {
  const r = await sq.get<{ locations?: SqLocation[] }>("/v2/locations");
  return (r.locations ?? []).filter((l) => (l.status ?? "ACTIVE") === "ACTIVE");
}

async function fetchCatalog(sq: SquareClient): Promise<SqCatalogObject[]> {
  return allPages(async (cursor) => {
    const r = await sq.get<{ objects?: SqCatalogObject[]; cursor?: string }>("/v2/catalog/list", { types: "ITEM,CATEGORY", cursor });
    return { items: r.objects ?? [], cursor: r.cursor };
  });
}

async function fetchCounts(sq: SquareClient, locationIds: string[]): Promise<SqInventoryCount[]> {
  if (!locationIds.length) return [];
  return allPages(async (cursor) => {
    const r = await sq.post<{ counts?: SqInventoryCount[]; cursor?: string }>("/v2/inventory/counts/batch-retrieve",
      { location_ids: locationIds, states: ["IN_STOCK"], limit: 1000, ...(cursor ? { cursor } : {}) });
    return { items: r.counts ?? [], cursor: r.cursor };
  });
}

async function fetchOrders(sq: SquareClient, locationIds: string[], since: Date): Promise<SqOrder[]> {
  const out: SqOrder[] = [];
  // Square searches at most 10 locations at a time.
  for (let i = 0; i < locationIds.length; i += 10) {
    out.push(...await allPages(async (cursor) => {
      const r = await sq.post<{ orders?: SqOrder[]; cursor?: string }>("/v2/orders/search", {
        location_ids: locationIds.slice(i, i + 10),
        limit: 500,
        ...(cursor ? { cursor } : {}),
        query: {
          filter: {
            state_filter: { states: ["OPEN", "COMPLETED", "CANCELED"] },
            date_time_filter: { updated_at: { start_at: since.toISOString() } },
          },
          sort: { sort_field: "UPDATED_AT", sort_order: "ASC" },
        },
      });
      return { items: r.orders ?? [], cursor: r.cursor };
    }));
  }
  return out;
}

/** Orders by id, for refunds that point at a sale outside this run's window. */
async function fetchOrdersById(sq: SquareClient, ids: string[]): Promise<SqOrder[]> {
  const out: SqOrder[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const r = await sq.post<{ orders?: SqOrder[] }>("/v2/orders/batch-retrieve", { order_ids: ids.slice(i, i + 100) });
    out.push(...(r.orders ?? []));
  }
  return out;
}

/** Each sale's payments (a tender's id is its payment's id), a few at a time. */
async function fetchPayments(sq: SquareClient, orders: SqOrder[]): Promise<Map<string, SqPayment[]>> {
  const wanted = orders.flatMap((o) => (o.tenders ?? []).filter((t) => t.id && t.type !== "NO_SALE").map((t) => ({ orderId: o.id, paymentId: t.id! })));
  const byOrder = new Map<string, SqPayment[]>();
  for (let i = 0; i < wanted.length; i += 5) {
    const got = await Promise.all(wanted.slice(i, i + 5).map(async (w) => {
      try {
        return { w, p: (await sq.get<{ payment?: SqPayment }>(`/v2/payments/${encodeURIComponent(w.paymentId)}`)).payment };
      } catch (e) {
        if (e instanceof SquareError && e.status === 404) return { w, p: undefined }; // e.g. a cash tender with no payment record
        throw e;
      }
    }));
    for (const { w, p } of got) if (p) byOrder.set(w.orderId, [...(byOrder.get(w.orderId) ?? []), p]);
  }
  return byOrder;
}

async function fetchCustomers(sq: SquareClient, ids: string[]): Promise<Map<string, SqCustomer>> {
  const found = new Map<string, SqCustomer>();
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const r = await sq.post<{ responses?: Record<string, { customer?: SqCustomer }> }>("/v2/customers/bulk-retrieve", { customer_ids: chunk });
    for (const [id, v] of Object.entries(r.responses ?? {})) if (v.customer) found.set(id, v.customer);
  }
  return found;
}

// ------------------------------------------------------------------ one run

export type SyncCounts = { locations: number; products: number; variants: number; archived: number; stock: number; orders: number; customers: number };

async function syncOnce(db: Firestore, businessId: string, sq: SquareClient, stored: StoredToken, now: Date): Promise<SyncCounts> {
  const root = `businesses/${businessId}`;
  const at = Timestamp.fromDate(now);
  const currency = ((await db.doc(root).get()).get("currency") as string | undefined) ?? "USD";

  const locations = await fetchLocations(sq);
  const locationIds = locations.map((l) => l.id);
  await upsert(db, `${root}/locations`, locations.map(mapLocation), at);

  const catalog = mapCatalog(await fetchCatalog(sq), currency);
  await upsert(db, `${root}/products`, catalog.products, at);
  await upsert(db, `${root}/variants`, catalog.variants, at);

  // Items gone from Square are archived, so past orders still make sense.
  const seen = new Set(catalog.products.map((p) => p.id));
  const ours = await db.collection(`${root}/products`).where("source", "==", "square").get();
  const gone = ours.docs.filter((d) => !seen.has(d.id) && d.get("status") !== "archived");
  for (let i = 0; i < gone.length; i += 400) {
    const batch = db.batch();
    gone.slice(i, i + 400).forEach((d) => batch.update(d.ref, { status: "archived", updatedAt: at, updatedBy: SQUARE_ACTOR, syncedAt: at }));
    await batch.commit();
  }

  const productByVariation = new Map(catalog.variants.map((v) => [v.data.externalId as string, v.data.productId as string]));
  const counts = (await fetchCounts(sq, locationIds)).filter((c) => (c.catalog_object_type ?? "ITEM_VARIATION") === "ITEM_VARIATION");
  await upsert(db, `${root}/stockLevels`, counts.map((c) => mapCount(c, productByVariation)), at);

  const since = stored.ordersCursor
    ? new Date(new Date(stored.ordersCursor).getTime() - OVERLAP_MS)
    : new Date(now.getTime() - FIRST_IMPORT_DAYS * 24 * 3600 * 1000);
  const changed = await fetchOrders(sq, locationIds, since);
  // A refund arrives as a new "return" order; the sale it refunds is fetched again so its total follows.
  const have = new Set(changed.map((o) => o.id));
  // Orders a person handed back to Square ("Follow Square again") are read again even if Square has not changed them.
  const handedBack = await db.collection(`${root}/orders`).where("refetch", "==", true).get();
  const again = handedBack.docs.map((d) => d.get("externalId") as string | undefined).filter((id): id is string => Boolean(id));
  const sources = [...new Set([...changed.filter(isReturnOnly).flatMap(returnSources), ...again])].filter((id) => !have.has(id));
  const orders = [...changed.filter((o) => !isReturnOnly(o)), ...(await fetchOrdersById(sq, sources))];
  const payments = await fetchPayments(sq, orders);
  const customerIds = [...new Set(orders.map((o) => buyerId(o, payments.get(o.id))).filter((id): id is string => Boolean(id)))];
  // Named profiles only: Square's blank card profiles would only add placeholder clients.
  const customers = new Map([...(await fetchCustomers(sq, customerIds))].filter(([, c]) => hasName(c)));
  await upsert(db, `${root}/customers`, [...customers.values()].map(mapCustomer), at);

  const mapped = orders.map((o) => mapOrder(o, customers, currency, payments.get(o.id) ?? [])).filter((o): o is NonNullable<typeof o> => o !== null);
  await upsert(db, `${root}/orders`, mapped.map(({ id, data }) => ({ id, data })), at, handSetOrderFields);
  if (!handedBack.empty) {
    const batch = db.batch();
    handedBack.docs.forEach((d) => batch.update(d.ref, { refetch: FieldValue.delete() }));
    await batch.commit();
  }
  for (const o of mapped) {
    await upsert(db, `${root}/orders/${o.id}/lines`, o.lines, at);
    await pruneLines(db, `${root}/orders/${o.id}`, new Set(o.lines.map((l) => l.id)));
  }

  const newest = changed.map((o) => o.updated_at).filter((s): s is string => Boolean(s)).sort().pop();
  if (newest && (!stored.ordersCursor || newest > stored.ordersCursor)) {
    await db.doc(tokenPath(businessId)).update({ ordersCursor: newest });
  }
  return {
    locations: locations.length, products: catalog.products.length, variants: catalog.variants.length, archived: gone.length,
    stock: counts.length, orders: mapped.length, customers: new Set([...customers.values()].map((c) => c.id)).size, // Square may return one merged profile for several old ids
  };
}

// ------------------------------------------------------------------ public entry

export type SyncOutcome = { ran: boolean; status?: "succeeded" | "failed"; counts?: SyncCounts; error?: string };

/**
 * Runs a sync unless one is already running for this business; in that case
 * it asks the running one to go round once more, so no change is missed.
 */
export async function runSquareSync(db: Firestore, businessId: string, cfg: SquareConfig, reason: string, now = () => new Date()): Promise<SyncOutcome> {
  const tokenRef = db.doc(tokenPath(businessId));
  const claim = async (): Promise<StoredToken | null> => db.runTransaction(async (tx) => {
    const snap = await tx.get(tokenRef);
    if (!snap.exists) return null;
    const t = snap.data() as StoredToken;
    if (t.syncLeaseUntil && t.syncLeaseUntil.toMillis() > now().getTime()) {
      tx.update(tokenRef, { rerun: true });
      return null;
    }
    tx.update(tokenRef, { syncLeaseUntil: Timestamp.fromMillis(now().getTime() + LEASE_MS), rerun: false });
    return t;
  });

  let stored = await claim();
  if (!stored) return { ran: false };
  let outcome: SyncOutcome = { ran: true };
  try {
    for (let round = 0; round < 3; round++) {
      outcome = await oneRun(db, businessId, cfg, stored, reason, now());
      const after = (await tokenRef.get()).data() as StoredToken | undefined;
      if (!after?.rerun || outcome.status === "failed") break;
      await tokenRef.update({ rerun: false });
      stored = after;
    }
  } finally {
    await tokenRef.update({ syncLeaseUntil: FieldValue.delete() }).catch(() => { /* disconnected meanwhile */ });
  }
  return outcome;
}

async function oneRun(db: Firestore, businessId: string, cfg: SquareConfig, stored: StoredToken, reason: string, now: Date): Promise<SyncOutcome> {
  const runRef: DocumentReference = db.collection(`businesses/${businessId}/syncRuns`).doc();
  const startedAt = Timestamp.fromDate(now);
  await runRef.set({ provider: "square", status: "running", startedAt, reason });
  try {
    const token = await accessToken(db, businessId, cfg, stored, now);
    const counts = await syncOnce(db, businessId, squareClient(cfg.env, token, cfg.fetch, cfg.apiVersion), stored, now);
    const finishedAt = Timestamp.now();
    await runRef.update({ status: "succeeded", finishedAt, counts });
    await db.doc(connectionPath(businessId)).set({ status: "connected", lastSyncAt: finishedAt, lastError: FieldValue.delete(), updatedAt: finishedAt }, { merge: true });
    return { ran: true, status: "succeeded", counts };
  } catch (e) {
    const expired = e instanceof SquareError && e.unauthorized;
    const message = expired
      ? "Square no longer accepts this connection. Connect Square again."
      : `Sync failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 500);
    console.error("square sync failed", businessId, e);
    const finishedAt = Timestamp.now();
    await runRef.update({ status: "failed", finishedAt, errors: [message] });
    await db.doc(connectionPath(businessId)).set({ status: expired ? "expired" : "error", lastError: message, updatedAt: finishedAt }, { merge: true });
    return { ran: true, status: "failed", error: message };
  }
}

export { sqId };
