/**
 * Pulls a shop's Etsy orders into Firestore. Read-only towards Etsy.
 *
 * Until importing is switched on for a business (connectorSettings/etsy
 * .importEnabled), a run only LOOKS: it records what recent orders look like,
 * without anything personal, so the "sold in person" rule can be found. Once
 * on, each run fetches orders changed since the last run (1-day overlap),
 * skips in-person orders by the business's rule, and files the rest once each.
 */
import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
import { backfillOrderItems, handedBackOrders, handSetOrderFields, pruneLines, runConnectorSync, upsert, type SyncOutcome } from "../connectors/common";
import { detectDuplicates } from "../connectors/duplicates";
import { open, seal } from "../square/crypto";
import { etsyClient, etsyToken, EtsyError, type EtsyApp, type EtsyClient, type EtsyToken, type Fetch } from "./api";
import { isInPerson, mapBuyer, mapReceipt, previewRow, updatedAt, type EtsyPayment, type EtsyReceipt, type InPersonRule } from "./map";

export const ETSY_ACTOR = "system:etsy";
export const FIRST_IMPORT_DAYS = 365;
const OVERLAP_S = 24 * 3600;
/** Etsy passes last an hour; renew one with less than this left. */
const REFRESH_WITHIN_MS = 5 * 60 * 1000;
const PREVIEW_MAX = 150;

export type EtsyConfig = EtsyApp & { tokenKey: string; redirectUri: string; fetch?: Fetch };

export const etsyTokenPath = (b: string) => `businesses/${b}/tokens/etsy`;
export const etsyConnectionPath = (b: string) => `businesses/${b}/connections/etsy`;
/** Kept apart from the token so reconnecting does not reset the decision. */
export const etsySettingsPath = (b: string) => `businesses/${b}/connectorSettings/etsy`;
export const etsyShopPath = (shopId: string | number) => `etsyShops/${shopId}`;

type StoredToken = {
  accessToken: string; // sealed
  refreshToken?: string; // sealed
  expiresAt?: Timestamp;
  shopId: string;
  userId: string;
  cursor?: number; // newest updated time seen, unix seconds
  syncLeaseUntil?: Timestamp;
  rerun?: boolean;
};

export type EtsySettings = { importEnabled?: boolean; inPersonRule?: InPersonRule };

export function sealedEtsyToken(t: EtsyToken, key: string, now = Date.now()) {
  return {
    accessToken: seal(t.access_token, key),
    ...(t.refresh_token ? { refreshToken: seal(t.refresh_token, key) } : {}),
    expiresAt: Timestamp.fromMillis(now + (t.expires_in ?? 3600) * 1000),
  };
}

async function accessToken(db: Firestore, businessId: string, cfg: EtsyConfig, stored: StoredToken, now: Date): Promise<string> {
  const left = stored.expiresAt ? stored.expiresAt.toMillis() - now.getTime() : 0;
  if (left > REFRESH_WITHIN_MS || !stored.refreshToken) return open(stored.accessToken, cfg.tokenKey);
  let fresh: EtsyToken;
  try {
    fresh = await etsyToken({ grant_type: "refresh_token", client_id: cfg.keystring, refresh_token: open(stored.refreshToken, cfg.tokenKey) }, cfg.fetch);
  } catch (e) {
    // A refused renewal (e.g. 90 days without a sync, or access removed on Etsy) means: connect again.
    if (e instanceof EtsyError && e.status >= 400 && e.status < 500) throw new EtsyError(401, e.message);
    throw e;
  }
  await db.doc(etsyTokenPath(businessId)).update({ ...sealedEtsyToken(fresh, cfg.tokenKey, now.getTime()), refreshedAt: FieldValue.serverTimestamp() });
  return fresh.access_token;
}

// ------------------------------------------------------------------ fetching

async function fetchReceipts(et: EtsyClient, shopId: string, since: number): Promise<EtsyReceipt[]> {
  const out: EtsyReceipt[] = [];
  for (let offset = 0; offset < 20000; offset += 100) {
    const r = await et.get<{ count?: number; results?: EtsyReceipt[] }>(`/v3/application/shops/${shopId}/receipts`,
      { min_last_modified: since, limit: 100, offset, sort_on: "updated", sort_order: "asc" });
    const page = r.results ?? [];
    out.push(...page);
    if (page.length < 100 || (r.count !== undefined && offset + 100 >= r.count)) return out;
  }
  return out;
}

async function fetchReceipt(et: EtsyClient, shopId: string, receiptId: string): Promise<EtsyReceipt | null> {
  try {
    return await et.get<EtsyReceipt>(`/v3/application/shops/${shopId}/receipts/${receiptId}`);
  } catch (e) {
    if (e instanceof EtsyError && e.status === 404) return null;
    throw e;
  }
}

/** Etsy's fees per order sit on its payment records. */
async function fetchPayments(et: EtsyClient, shopId: string, receipts: EtsyReceipt[]): Promise<Map<number, EtsyPayment[]>> {
  const out = new Map<number, EtsyPayment[]>();
  for (let i = 0; i < receipts.length; i += 5) {
    await Promise.all(receipts.slice(i, i + 5).map(async (r) => {
      try {
        const p = await et.get<{ results?: EtsyPayment[] }>(`/v3/application/shops/${shopId}/receipts/${r.receipt_id}/payments`);
        out.set(r.receipt_id, p.results ?? []);
      } catch (e) {
        if (!(e instanceof EtsyError && (e.status === 404 || e.status === 400))) throw e; // no payment record: no fee
      }
    }));
  }
  return out;
}

// ------------------------------------------------------------------ one run

export type EtsyCounts = { seen: number; orders: number; inPerson: number; customers: number; previewed: number; autoMerged: number; suggested: number };

async function syncOnce(db: Firestore, businessId: string, et: EtsyClient, stored: StoredToken, settings: EtsySettings, now: Date) {
  const root = `businesses/${businessId}`;
  const nowS = Math.floor(now.getTime() / 1000);
  const firstSince = nowS - FIRST_IMPORT_DAYS * 24 * 3600;

  // Look first: record the shape of recent orders, write no orders.
  if (!settings.importEnabled) {
    const recent = (await fetchReceipts(et, stored.shopId, firstSince)).sort((a, b) => updatedAt(b) - updatedAt(a)).slice(0, PREVIEW_MAX);
    const keys = [...new Set(recent.flatMap((r) => Object.keys(r)))].sort();
    const paymentMethods = Object.fromEntries([...new Set(recent.map((r) => r.payment_method ?? ""))].map((m) => [m || "(none)", recent.filter((r) => (r.payment_method ?? "") === m).length]));
    return {
      counts: { seen: recent.length, orders: 0, inPerson: 0, customers: 0, previewed: recent.length, autoMerged: 0, suggested: 0 },
      record: { mode: "preview", preview: recent.map(previewRow), previewKeys: keys, paymentMethods },
    };
  }

  const at = Timestamp.fromDate(now);
  const currency = ((await db.doc(root).get()).get("currency") as string | undefined) ?? "USD";
  const since = stored.cursor ? stored.cursor - OVERLAP_S : firstSince;
  const changed = await fetchReceipts(et, stored.shopId, since);
  const have = new Set(changed.map((r) => String(r.receipt_id)));
  const handedBack = await handedBackOrders(db, businessId, "etsy");
  const again = (await Promise.all(handedBack.ids.filter((id) => !have.has(id)).map((id) => fetchReceipt(et, stored.shopId, id)))).filter((r): r is EtsyReceipt => r !== null);
  const all = [...changed, ...again];

  // Etsy's copies of in-person Square sales are imported, marked, and merged into their Square twin below.
  const inPersonIds = new Set(all.filter((r) => isInPerson(r, settings.inPersonRule)).map((r) => r.receipt_id));
  const receipts = all;
  const payments = await fetchPayments(et, stored.shopId, receipts);

  // Link items to products the app already has, by SKU.
  const variants = await db.collection(`${root}/variants`).select("sku").get();
  const variantBySku = new Map(variants.docs.map((d) => [d.get("sku") as string, d.id]));

  const buyers = new Map(receipts.map(mapBuyer).filter((b): b is NonNullable<typeof b> => b !== null).map((b) => [b.id, b]));
  await upsert(db, `${root}/customers`, [...buyers.values()], at, ETSY_ACTOR);
  const mapped = receipts.map((r) => {
    const m = mapReceipt(r, currency, payments.get(r.receipt_id) ?? [], variantBySku);
    if (inPersonIds.has(r.receipt_id)) m.data.inPerson = true;
    return m;
  });
  await upsert(db, `${root}/orders`, mapped.map(({ id, data }) => ({ id, data })), at, ETSY_ACTOR, handSetOrderFields);
  await handedBack.clear();
  for (const o of mapped) {
    await upsert(db, `${root}/orders/${o.id}/lines`, o.lines, at, ETSY_ACTOR);
    await pruneLines(db, `${root}/orders/${o.id}`, new Set(o.lines.map((l) => l.id)), "etsy");
  }

  await backfillOrderItems(db, businessId, db.doc(etsyTokenPath(businessId)));
  const dupes = await detectDuplicates(db, businessId, mapped.map((o) => o.id), ETSY_ACTOR);

  const newest = Math.max(0, ...changed.map(updatedAt));
  if (newest && (!stored.cursor || newest > stored.cursor)) await db.doc(etsyTokenPath(businessId)).update({ cursor: newest });
  return {
    counts: { seen: all.length, orders: mapped.length, inPerson: inPersonIds.size, customers: buyers.size, previewed: 0, ...dupes },
    record: { mode: "import" },
  };
}

export function runEtsySync(db: Firestore, businessId: string, cfg: EtsyConfig, reason: string, now = () => new Date()): Promise<SyncOutcome<EtsyCounts>> {
  return runConnectorSync<StoredToken, EtsyCounts>({
    db, businessId, provider: "etsy", reason, now,
    tokenRef: db.doc(etsyTokenPath(businessId)),
    connectionRef: db.doc(etsyConnectionPath(businessId)),
    work: async (stored, at) => {
      const settings = ((await db.doc(etsySettingsPath(businessId)).get()).data() ?? {}) as EtsySettings;
      const token = await accessToken(db, businessId, cfg, stored, at);
      const result = await syncOnce(db, businessId, etsyClient(cfg, token, cfg.fetch), stored, settings, at);
      // The Connections page shows which mode the shop is in.
      await db.doc(etsyConnectionPath(businessId)).set({ mode: settings.importEnabled ? "import" : "preview" }, { merge: true });
      return result;
    },
    unauthorized: (e) => e instanceof EtsyError && e.unauthorized,
    expiredMessage: "Etsy no longer accepts this connection. Connect Etsy again.",
  });
}
