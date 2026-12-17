/**
 * Finding the same sale recorded twice: for example an in-person Square sale
 * that Etsy also records. Pure scoring first (tested on its own), then the
 * database work: merge strong matches, suggest weaker ones.
 *
 * A merge marks the copy with `mergedInto: <main order id>`; the main order
 * lists its copies in `mergedFrom`. Copies do not count as sales (the ledger
 * skips their income) but their fees still count. Undoing a merge, or saying
 * "not the same", records the pair in `notDuplicateOf` so it is never merged
 * or suggested again.
 */
import { FieldValue, Timestamp, type DocumentData, type Firestore } from "firebase-admin/firestore";

/** Strong: same amount, this close in time, and the same items. */
export const STRONG_WINDOW_MS = 15 * 60 * 1000;
/**
 * An in-person copy (Etsy's copy of a Square sale) lands seconds after the sale:
 * 6 to 8 seconds in the live shop. Pair it with a same-amount sale on another
 * platform from at most 30 seconds after to 3 minutes before it.
 */
export const COPY_AFTER_MAX_MS = 3 * 60 * 1000;
export const COPY_BEFORE_MAX_MS = 30 * 1000;
/** Weak: same amount within this long; only ever suggested. */
export const WEAK_WINDOW_MS = 36 * 3600 * 1000;
/** Which order counts when two are merged automatically: the platform the sale happened on. */
const RANK: Record<string, number> = { square: 3, etsy: 2, manual: 1 };

export type OrderLite = {
  id: string;
  source: string;
  status: string;
  total: number;
  /** Shipping included in the total; an in-person copy may leave it out. */
  shipping?: number;
  placedAt: number; // ms
  /** Item keys with quantities: the known product when linked, else the name, lower-cased. */
  items: string[];
  inPerson?: boolean;
  mergedInto?: string;
  notDuplicateOf?: string[];
};

export type MatchKind = "strong" | "weak";

const sameItems = (a: string[], b: string[]) => a.length > 0 && a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");

/** How alike two orders are; null when they must not be paired at all. */
export function matchKind(a: OrderLite, b: OrderLite): MatchKind | null {
  if (a.id === b.id || a.source === b.source) return null;
  if (a.mergedInto || b.mergedInto) return null;
  if (a.notDuplicateOf?.includes(b.id) || b.notDuplicateOf?.includes(a.id)) return null;
  if (a.status === "cancelled" || b.status === "cancelled") return null;
  if (a.total <= 0 || a.total !== b.total) return null;
  const dt = Math.abs(a.placedAt - b.placedAt);
  if (dt <= STRONG_WINDOW_MS && sameItems(a.items, b.items)) return "strong";
  return dt <= WEAK_WINDOW_MS ? "weak" : null;
}

/**
 * For an in-person copy and a possible original: how many ms after the
 * original the copy landed, or null when they cannot be copy and original.
 */
export function copyGap(copy: OrderLite, original: OrderLite): number | null {
  if (!copy.inPerson || original.inPerson) return null;
  // Etsy copies a Square sale without Square's shipping: $20.12 with $7.00 shipping arrives as $13.12.
  const withoutShipping = original.shipping ? { ...original, total: original.total - original.shipping } : null;
  if (matchKind(copy, original) === null && (!withoutShipping || matchKind(copy, withoutShipping) === null)) return null;
  const gap = copy.placedAt - original.placedAt;
  return gap >= -COPY_BEFORE_MAX_MS && gap <= COPY_AFTER_MAX_MS ? gap : null;
}

/** The order that should count: higher-ranked platform; on a tie, the earlier one. */
export function mainOf(a: OrderLite, b: OrderLite): [main: OrderLite, copy: OrderLite] {
  const ra = RANK[a.source] ?? 0, rb = RANK[b.source] ?? 0;
  if (ra !== rb) return ra > rb ? [a, b] : [b, a];
  return a.placedAt <= b.placedAt ? [a, b] : [b, a];
}

export type Decision = { kind: MatchKind; main: string; copy: string };

/**
 * For each changed order, its best partner in the pool. A strong match is
 * merged only when it is the one and only strong candidate on both sides;
 * otherwise it is downgraded to a suggestion.
 */
export function decide(changed: OrderLite[], pool: OrderLite[]): Decision[] {
  const byId = new Map(pool.map((o) => [o.id, o]));
  for (const c of changed) byId.set(c.id, c);
  const all = [...byId.values()];
  const strongOf = (o: OrderLite) => all.filter((x) => matchKind(o, x) === "strong");
  const out: Decision[] = [];
  const used = new Set<string>();

  // In-person copies first: closest pairs win, one to one. Several identical
  // sales a minute apart then still each find their own copy.
  const changedIds = new Set(changed.map((c) => c.id));
  const pairs = all.filter((c) => c.inPerson).flatMap((c) => all.map((o) => ({ c, o, gap: copyGap(c, o) })))
    .filter((p): p is { c: OrderLite; o: OrderLite; gap: number } => p.gap !== null && (changedIds.has(p.c.id) || changedIds.has(p.o.id)))
    .sort((p, q) => Math.abs(p.gap) - Math.abs(q.gap));
  for (const { c, o } of pairs) {
    if (used.has(c.id) || used.has(o.id)) continue;
    const [main, copy] = mainOf(o, c);
    out.push({ kind: "strong", main: main.id, copy: copy.id });
    used.add(c.id); used.add(o.id);
  }

  for (const c of changed) {
    if (used.has(c.id)) continue;
    const pairs = all.map((x) => ({ x, kind: matchKind(c, x) })).filter((p): p is { x: OrderLite; kind: MatchKind } => p.kind !== null && !used.has(p.x.id));
    if (!pairs.length) continue;
    const strong = pairs.filter((p) => p.kind === "strong");
    const unique = strong.length === 1 && strongOf(strong[0].x).length === 1;
    const best = unique ? strong[0] : pairs.sort((p, q) => Math.abs(p.x.placedAt - c.placedAt) - Math.abs(q.x.placedAt - c.placedAt))[0];
    const [main, copy] = mainOf(c, best.x);
    out.push({ kind: unique ? "strong" : "weak", main: main.id, copy: copy.id });
    used.add(c.id); used.add(best.x.id);
  }
  return out;
}

// ------------------------------------------------------------------ database

const ms = (v: unknown) => (v instanceof Timestamp ? v.toMillis() : v instanceof Date ? v.getTime() : 0);

async function lite(db: Firestore, root: string, id: string, d: DocumentData): Promise<OrderLite> {
  const lines = await db.collection(`${root}/orders/${id}/lines`).get();
  return {
    id, source: d.source ?? "manual", status: d.status, total: d.total ?? 0, shipping: d.shipping ?? 0, placedAt: ms(d.placedAt),
    items: lines.docs.map((l) => `${l.get("variantId") ?? String(l.get("name") ?? "").trim().toLowerCase()}×${l.get("quantity") ?? 1}`),
    inPerson: d.inPerson === true, mergedInto: d.mergedInto, notDuplicateOf: d.notDuplicateOf,
  };
}

/** Marks `copyId` as merged into `mainId`. Used by syncs (auto) and kept in step with the app's own merge. */
export async function mergeOrders(db: Firestore, businessId: string, mainId: string, copyId: string, kind: "auto" | "hand", actor: string) {
  const root = `businesses/${businessId}/orders`;
  await db.runTransaction(async (tx) => {
    const [main, copy] = await Promise.all([tx.get(db.doc(`${root}/${mainId}`)), tx.get(db.doc(`${root}/${copyId}`))]);
    if (!main.exists || !copy.exists || main.get("mergedInto") || copy.get("mergedInto")) return;
    const stamp = { updatedAt: FieldValue.serverTimestamp(), updatedBy: actor };
    tx.update(copy.ref, { mergedInto: mainId, mergeKind: kind, possibleDuplicateOf: FieldValue.delete(), ...stamp });
    tx.update(main.ref, { mergedFrom: FieldValue.arrayUnion(copyId), possibleDuplicateOf: FieldValue.delete(), ...stamp });
  });
}

export type DuplicateCounts = { autoMerged: number; suggested: number };

/**
 * After a sync: compare the orders it touched with everything placed within
 * two days of them. Strong, unique matches are merged; the rest are suggested
 * on the copy (`possibleDuplicateOf`), unless already suggested or dismissed.
 */
export async function detectDuplicates(db: Firestore, businessId: string, changedIds: string[], actor: string): Promise<DuplicateCounts> {
  if (!changedIds.length) return { autoMerged: 0, suggested: 0 };
  const root = `businesses/${businessId}`;
  const changedSnaps = (await db.getAll(...changedIds.map((id) => db.doc(`${root}/orders/${id}`)))).filter((s) => s.exists && !s.get("mergedInto"));
  if (!changedSnaps.length) return { autoMerged: 0, suggested: 0 };
  const times = changedSnaps.map((s) => ms(s.get("placedAt")));
  const from = Timestamp.fromMillis(Math.min(...times) - 2 * 24 * 3600 * 1000);
  const to = Timestamp.fromMillis(Math.max(...times) + 2 * 24 * 3600 * 1000);
  const totals = new Set(changedSnaps.flatMap((s) => [s.get("total") as number, (s.get("total") as number) - ((s.get("shipping") as number) ?? 0)]));
  const near = (await db.collection(`${root}/orders`).where("placedAt", ">=", from).where("placedAt", "<=", to).get()).docs
    .filter((d) => (totals.has(d.get("total")) || totals.has(d.get("total") - (d.get("shipping") ?? 0))) && !d.get("mergedInto"));
  const changed = await Promise.all(changedSnaps.map((s) => lite(db, root, s.id, s.data()!)));
  const pool = await Promise.all(near.map((d) => lite(db, root, d.id, d.data())));

  let autoMerged = 0, suggested = 0;
  for (const d of decide(changed, pool)) {
    if (d.kind === "strong") {
      await mergeOrders(db, businessId, d.main, d.copy, "auto", actor);
      autoMerged++;
    } else {
      const copyRef = db.doc(`${root}/orders/${d.copy}`);
      const current = (await copyRef.get()).get("possibleDuplicateOf");
      if (current !== d.main) {
        await copyRef.update({ possibleDuplicateOf: d.main, updatedAt: FieldValue.serverTimestamp(), updatedBy: actor });
        suggested++;
      }
    }
  }
  return { autoMerged, suggested };
}
