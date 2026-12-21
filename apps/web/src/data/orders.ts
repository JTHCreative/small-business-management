import {
  Timestamp, arrayRemove, arrayUnion, deleteField, getCountFromServer, getDoc, getDocs, limit, orderBy, query, runTransaction, where, type QueryConstraint,
} from "firebase/firestore";
import { MAX_ORDER_TAGS, MAX_TAG_LENGTH, stockLevelId, summarizeItems, type Order, type OrderLine, type OrderTag, type StockMovement } from "@sbm/schema";
import { db } from "../lib/firebase";
import { col, compact, newId, onCreate, onUpdate, ref, type WithId } from "./common";
import { useLiveDoc, useLiveQuery } from "./useLive";
import { useAsync } from "../lib/useAsync";

export type OrderStatus = Order["status"];
export type Channel = Order["channel"];

/** What the status means to the person running the shop. */
export const STATUS_LABEL: Record<OrderStatus, string> = {
  open: "Unpaid", paid: "To ship", shipped: "Shipped", completed: "Completed", cancelled: "Cancelled", refunded: "Refunded",
};
/** Channels a person can pick when entering an order by hand. Square and Etsy orders arrive by sync. */
export const MANUAL_CHANNELS: Channel[] = ["market", "website", "wholesale", "other"];

export type LineInput = { name: string; variantId?: string; productId?: string; quantity: number; unitPrice: number };
export type Totals = { subtotal: number; discount: number; shipping: number; tax: number; total: number };

export function computeTotals(lines: Pick<LineInput, "quantity" | "unitPrice">[], extras: { discount?: number; shipping?: number; tax?: number } = {}): Totals {
  const subtotal = lines.reduce((n, l) => n + l.quantity * l.unitPrice, 0);
  const discount = Math.min(extras.discount ?? 0, subtotal);
  const shipping = extras.shipping ?? 0;
  const tax = extras.tax ?? 0;
  return { subtotal, discount, shipping, tax, total: subtotal - discount + shipping + tax };
}

/** The next steps a person can take from each status, for orders entered by hand. */
export function nextSteps(status: OrderStatus): { to: OrderStatus; label: string; primary?: boolean }[] {
  switch (status) {
    case "open": return [{ to: "paid", label: "Mark as paid", primary: true }, { to: "cancelled", label: "Cancel order" }];
    case "paid": return [{ to: "shipped", label: "Mark as shipped", primary: true }, { to: "completed", label: "Mark as completed" }, { to: "cancelled", label: "Cancel order" }];
    case "shipped": return [{ to: "completed", label: "Mark as completed", primary: true }];
    default: return [];
  }
}

export type OrdersFilter = {
  /** One or more statuses; empty or missing means every status. */
  statuses?: OrderStatus[]; channel?: Channel; itemKey?: string; eventId?: string; tagsAny?: string[]; from?: Date; to?: Date;
  /** Only the orders a person hid. Every other filter is then applied by the caller. */
  hiddenOnly?: boolean;
};

export function useOrders(businessId: string, filter: OrdersFilter, pageSize: number) {
  const statuses = [...(filter.statuses ?? [])].sort();
  return useLiveQuery<Order>(() => {
    const parts: QueryConstraint[] = [];
    if (filter.hiddenOnly) {
      // Hidden orders are few: one simple query, and the screen narrows it down.
      if (filter.from) parts.push(where("placedAt", ">=", Timestamp.fromDate(filter.from)));
      if (filter.to) parts.push(where("placedAt", "<=", Timestamp.fromDate(filter.to)));
      return query(col(businessId, "orders"), where("hidden", "==", true), ...parts, orderBy("placedAt", "desc"), limit(pageSize + 1));
    }
    if (statuses.length === 1) parts.push(where("status", "==", statuses[0]));
    else if (statuses.length > 1) parts.push(where("status", "in", statuses));
    if (filter.channel) parts.push(where("channel", "==", filter.channel));
    if (filter.itemKey) parts.push(where("itemKeys", "array-contains", filter.itemKey));
    if (filter.eventId) parts.push(where("eventId", "==", filter.eventId));
    // A query may hold at most 30 "this or that" combinations: several statuses times several tags can pass that.
    if (filter.tagsAny?.length && Math.max(1, statuses.length) * filter.tagsAny.length <= 30) parts.push(where("tags", "array-contains-any", filter.tagsAny));
    // A range on the field the list is already sorted by, so it needs no index of its own.
    if (filter.from) parts.push(where("placedAt", ">=", Timestamp.fromDate(filter.from)));
    if (filter.to) parts.push(where("placedAt", "<=", Timestamp.fromDate(filter.to)));
    // One extra so the screen knows whether there is another page.
    return query(col(businessId, "orders"), ...parts, orderBy("placedAt", "desc"), limit(pageSize + 1));
  }, [businessId, filter.hiddenOnly, statuses.join(","), filter.channel, filter.itemKey, filter.eventId, filter.tagsAny?.join("\u0000"), filter.from?.getTime(), filter.to?.getTime(), pageSize]);
}

/** How many orders wait on the shop: paid and not yet shipped, and not yet paid. Counted on the server. */
/** `refresh`: change it to count again (after hiding an order, say). */
export function useOrderCounts(businessId: string, refresh = 0) {
  return useAsync(async () => {
    const count = async (status: OrderStatus, only?: "copies" | "hidden") =>
      (await getCountFromServer(query(col(businessId, "orders"), where("status", "==", status),
        ...(only === "copies" ? [where("mergedInto", ">", "")] : only === "hidden" ? [where("hidden", "==", true)] : [])))).data().count;
    // A merged copy is the same sale as another order: not a second parcel to ship or bill to chase. A hidden order was put out of the way on purpose.
    const [paid, open, paidCopies, openCopies, paidHidden, openHidden] = await Promise.all([
      count("paid"), count("open"), count("paid", "copies"), count("open", "copies"), count("paid", "hidden"), count("open", "hidden"),
    ]);
    return { toShip: paid - paidCopies - paidHidden, unpaid: open - openCopies - openHidden };
  }, [businessId, refresh]);
}

export function useOrder(businessId: string, orderId: string) {
  const order = useLiveDoc<Order>(() => ref(businessId, "orders", orderId), [businessId, orderId]);
  const lines = useLiveQuery<OrderLine>(() => col(businessId, "orders", orderId, "lines"), [businessId, orderId]);
  return { order, lines };
}

/** Total items on an order, summed from its lines. Only for orders saved before they carried `itemCount`. */
export function useOrderQty(businessId: string, orderId: string) {
  return useAsync(async () => {
    const snap = await getDocs(col(businessId, "orders", orderId, "lines"));
    return snap.docs.reduce((n, d) => n + ((d.get("quantity") as number | undefined) ?? 0), 0);
  }, [businessId, orderId]);
}

export type NewOrder = {
  channel: Channel; status: "open" | "paid" | "completed"; currency: string; customerName?: string; notes?: string;
  /** A saved client this sale belongs to, so it shows in their history and totals. */
  customerId?: string;
  /** The event (craft fair, market…) this sale was made at. */
  eventId?: string;
  lines: LineInput[]; discount?: number; shipping?: number; tax?: number;
  /** Where the stock comes from. Omit to record the sale without touching stock. */
  locationId?: string;
};

/**
 * Record an order entered by hand: the order, its lines, and the stock that
 * left, all in one transaction so a failure leaves nothing half-written.
 */
export async function createManualOrder(businessId: string, uid: string, input: NewOrder): Promise<string> {
  if (input.lines.length === 0) throw new Error("An order needs at least one item");
  const orderId = newId(businessId, "orders");
  const totals = computeTotals(input.lines, input);
  const tracked = input.locationId ? input.lines.filter((l) => l.variantId) : [];
  // Combine lines for the same variant so each stock level is read and written once.
  const perVariant = new Map<string, { quantity: number; productId?: string }>();
  for (const l of tracked) {
    const cur = perVariant.get(l.variantId!);
    perVariant.set(l.variantId!, { quantity: (cur?.quantity ?? 0) + l.quantity, productId: l.productId ?? cur?.productId });
  }

  await runTransaction(db, async (tx) => {
    const levels = await Promise.all([...perVariant.keys()].map(async (variantId) => {
      const levelRef = ref(businessId, "stockLevels", stockLevelId(variantId, input.locationId!));
      return { variantId, levelRef, snap: await tx.get(levelRef) };
    }));

    tx.set(ref(businessId, "orders", orderId), {
      channel: input.channel, status: input.status, currency: input.currency, ...totals, fees: 0, ...summarizeItems(input.lines),
      placedAt: onCreate(uid).createdAt, ...compact({ customerName: input.customerName, customerId: input.customerId, eventId: input.eventId, notes: input.notes }), ...onCreate(uid),
    });
    input.lines.forEach((l, i) => {
      tx.set(ref(businessId, "orders", orderId, "lines", String(i + 1)), {
        name: l.name, quantity: l.quantity, unitPrice: l.unitPrice, ...compact({ variantId: l.variantId }), ...onCreate(uid),
      });
    });
    for (const { variantId, levelRef, snap } of levels) {
      const { quantity, productId } = perVariant.get(variantId)!;
      if (snap.exists()) {
        tx.update(levelRef, { quantity: (snap.get("quantity") as number) - quantity, ...onUpdate(uid) });
      } else {
        tx.set(levelRef, { variantId, locationId: input.locationId, quantity: -quantity, ...compact({ productId }), ...onCreate(uid) });
      }
      tx.set(ref(businessId, "stockMovements", newId(businessId, "stockMovements")), {
        variantId, locationId: input.locationId, delta: -quantity, reason: "sale", orderId, ...onCreate(uid),
      });
    }
  });
  return orderId;
}

export type Shipment = { carrier?: string; trackingNumber?: string };

/**
 * Move an order to a new status. Cancelling puts back any stock this order
 * took, by reversing its recorded stock movements.
 */
export async function setOrderStatus(businessId: string, uid: string, orderId: string, to: OrderStatus, shipment?: Shipment) {
  const orderRef = ref(businessId, "orders", orderId);
  const taken = to === "cancelled"
    ? (await getDocs(query(col(businessId, "stockMovements"), where("orderId", "==", orderId)))).docs.map((d) => d.data() as StockMovement)
    : [];
  // Net per variant and location, so cancelling twice or partial returns cannot over-restock.
  const net = new Map<string, { variantId: string; locationId: string; delta: number }>();
  for (const m of taken) {
    const key = stockLevelId(m.variantId, m.locationId);
    net.set(key, { variantId: m.variantId, locationId: m.locationId, delta: (net.get(key)?.delta ?? 0) + m.delta });
  }
  const toReturn = [...net.values()].filter((n) => n.delta < 0);

  await runTransaction(db, async (tx) => {
    const order = await tx.get(orderRef);
    if (!order.exists()) throw new Error("This order no longer exists");
    const from = order.get("status") as OrderStatus;
    if (order.get("source") && order.get("source") !== "manual") throw new Error("This order is managed on its sales platform");
    if (!nextSteps(from).some((s) => s.to === to)) throw new Error("This order was changed by someone else. Reload and try again.");
    const levels = await Promise.all(toReturn.map(async (n) => {
      const levelRef = ref(businessId, "stockLevels", stockLevelId(n.variantId, n.locationId));
      return { n, levelRef, snap: await tx.get(levelRef) };
    }));

    const fulfilment = to === "shipped"
      ? { fulfilment: { ...compact({ carrier: shipment?.carrier, trackingNumber: shipment?.trackingNumber }), shippedAt: onUpdate(uid).updatedAt } }
      : {};
    tx.update(orderRef, { status: to, ...fulfilment, ...onUpdate(uid) });
    for (const { n, levelRef, snap } of levels) {
      if (snap.exists()) tx.update(levelRef, { quantity: (snap.get("quantity") as number) - n.delta, ...onUpdate(uid) });
      tx.set(ref(businessId, "stockMovements", newId(businessId, "stockMovements")), {
        variantId: n.variantId, locationId: n.locationId, delta: -n.delta, reason: "return", orderId, note: "Order cancelled", ...onCreate(uid),
      });
    }
  });
}

/** Every status, in the order a sale normally moves through them. */
export const ALL_STATUSES: OrderStatus[] = ["open", "paid", "shipped", "completed", "cancelled", "refunded"];

export const isSynced = (o: { source?: string }) => Boolean(o.source && o.source !== "manual");

/**
 * Set any status, from anywhere (the status menu). On a hand-entered order the
 * stock follows: cancelling puts back what the order took, and un-cancelling
 * takes it again. On a synced order only the status changes, and it is marked
 * as set by hand so the next sync leaves it alone; the platform is not changed.
 */
export async function changeOrderStatus(businessId: string, uid: string, orderId: string, to: OrderStatus) {
  const orderRef = ref(businessId, "orders", orderId);
  const moves = (await getDocs(query(col(businessId, "stockMovements"), where("orderId", "==", orderId)))).docs.map((d) => d.data() as StockMovement);
  await runTransaction(db, async (tx) => {
    const order = await tx.get(orderRef);
    if (!order.exists()) throw new Error("This order no longer exists");
    const from = order.get("status") as OrderStatus;
    if (from === to) return;
    const synced = isSynced({ source: order.get("source") });

    // What this order should have taken from each shelf: its sales, unless cancelled.
    const net = new Map<string, { variantId: string; locationId: string; now: number; sold: number }>();
    if (!synced) {
      for (const m of moves) {
        const key = stockLevelId(m.variantId, m.locationId);
        const cur = net.get(key) ?? { variantId: m.variantId, locationId: m.locationId, now: 0, sold: 0 };
        cur.now += m.delta;
        if (m.reason === "sale") cur.sold += m.delta;
        net.set(key, cur);
      }
    }
    const changes = [...net.values()]
      .map((n) => ({ ...n, delta: (to === "cancelled" ? 0 : n.sold) - n.now }))
      .filter((n) => n.delta !== 0);
    const levels = await Promise.all(changes.map(async (n) => {
      const levelRef = ref(businessId, "stockLevels", stockLevelId(n.variantId, n.locationId));
      return { n, levelRef, snap: await tx.get(levelRef) };
    }));

    const shipped = to === "shipped" && !order.get("fulfilment.shippedAt") ? { "fulfilment.shippedAt": onUpdate(uid).updatedAt } : {};
    tx.update(orderRef, { status: to, ...(synced ? { statusSetByHand: true } : {}), ...shipped, ...onUpdate(uid) });
    for (const { n, levelRef, snap } of levels) {
      if (snap.exists()) tx.update(levelRef, { quantity: (snap.get("quantity") as number) + n.delta, ...onUpdate(uid) });
      tx.set(ref(businessId, "stockMovements", newId(businessId, "stockMovements")), {
        variantId: n.variantId, locationId: n.locationId, delta: n.delta, reason: n.delta > 0 ? "return" : "sale", orderId,
        note: n.delta > 0 ? "Order cancelled" : "Order reinstated", ...onCreate(uid),
      });
    }
  });
}

/** Link an order to a client, or to none (a walk-up sale). On a synced order this sticks through syncs. */
export async function setOrderClient(businessId: string, uid: string, orderId: string, client: { id: string; name: string } | null) {
  await runTransaction(db, async (tx) => {
    const orderRef = ref(businessId, "orders", orderId);
    const order = await tx.get(orderRef);
    if (!order.exists()) throw new Error("This order no longer exists");
    tx.update(orderRef, {
      customerId: client ? client.id : deleteField(),
      customerName: client ? client.name : deleteField(),
      ...(isSynced({ source: order.get("source") }) ? { clientSetByHand: true } : {}),
      ...onUpdate(uid),
    });
  });
}

/** "Follow Square again": forget what was set by hand; the next sync reads the order afresh. */
export async function handBackToSource(businessId: string, uid: string, orderId: string) {
  await runTransaction(db, async (tx) => {
    tx.update(ref(businessId, "orders", orderId), { statusSetByHand: deleteField(), clientSetByHand: deleteField(), refetch: true, ...onUpdate(uid) });
  });
}

// ------------------------------------------------------------------ the same sale recorded twice

/** When two orders are one sale, the platform it happened on counts: Square, then Etsy, then hand-entered. */
const RANK: Record<string, number> = { square: 3, etsy: 2, meta: 2, manual: 1 };
export const rankOf = (o: { source?: string }) => RANK[o.source ?? "manual"] ?? 0;

/** Every order waiting for a "same sale?" decision, however old (not just the loaded page). */
export function useDuplicateSuggestions(businessId: string) {
  return useLiveQuery<Order>(() => query(col(businessId, "orders"), where("possibleDuplicateOf", ">", ""), limit(200)), [businessId]);
}

/** Orders placed within a week either side: the candidates to merge with. */
export function useOrdersNear(businessId: string, placedAt: Date | undefined) {
  const t = placedAt?.getTime() ?? 0;
  return useLiveQuery<Order>(() => query(col(businessId, "orders"),
    where("placedAt", ">=", Timestamp.fromMillis(t - 7 * 86_400_000)), where("placedAt", "<=", Timestamp.fromMillis(t + 7 * 86_400_000)),
    orderBy("placedAt", "desc"), limit(300)), [businessId, t]);
}

/**
 * Merge `copyId` into `mainId`: the copy stays, marked, but no longer counts as
 * a sale (its own fee still does). Both are updated together.
 */
export async function mergeOrders(businessId: string, uid: string, mainId: string, copyId: string) {
  if (mainId === copyId) throw new Error("Choose a different order");
  await runTransaction(db, async (tx) => {
    const mainRef = ref(businessId, "orders", mainId), copyRef = ref(businessId, "orders", copyId);
    const [main, copy] = await Promise.all([tx.get(mainRef), tx.get(copyRef)]);
    if (!main.exists() || !copy.exists()) throw new Error("One of these orders no longer exists");
    if (main.get("mergedInto") || copy.get("mergedInto")) throw new Error("One of these orders is already merged into another");
    if (copy.get("mergedFrom")?.length) throw new Error("That order already has copies merged into it; merge the other way round");
    tx.update(copyRef, { mergedInto: mainId, mergeKind: "hand", possibleDuplicateOf: deleteField(), ...onUpdate(uid) });
    tx.update(mainRef, { mergedFrom: arrayUnion(copyId), possibleDuplicateOf: deleteField(), ...onUpdate(uid) });
  });
}

/** Undo a merge. The pair is remembered as "not the same", so it is never merged again automatically. */
export async function unmergeOrder(businessId: string, uid: string, copyId: string) {
  await runTransaction(db, async (tx) => {
    const copyRef = ref(businessId, "orders", copyId);
    const copy = await tx.get(copyRef);
    const mainId = copy.get("mergedInto") as string | undefined;
    if (!copy.exists() || !mainId) return;
    const mainRef = ref(businessId, "orders", mainId);
    const main = await tx.get(mainRef);
    tx.update(copyRef, { mergedInto: deleteField(), mergeKind: deleteField(), notDuplicateOf: arrayUnion(mainId), ...onUpdate(uid) });
    if (main.exists()) tx.update(mainRef, { mergedFrom: arrayRemove(copyId), notDuplicateOf: arrayUnion(copyId), ...onUpdate(uid) });
  });
}

/** "Not the same sale": clears the suggestion and remembers the pair. */
export async function dismissDuplicate(businessId: string, uid: string, orderId: string, otherId: string) {
  await runTransaction(db, async (tx) => {
    const a = ref(businessId, "orders", orderId), b = ref(businessId, "orders", otherId);
    const other = await tx.get(b);
    tx.update(a, { possibleDuplicateOf: deleteField(), notDuplicateOf: arrayUnion(otherId), ...onUpdate(uid) });
    if (other.exists()) tx.update(b, { notDuplicateOf: arrayUnion(orderId), ...onUpdate(uid) });
  });
}

export async function saveOrderNotes(businessId: string, uid: string, orderId: string, notes: string) {
  await runTransaction(db, async (tx) => {
    tx.update(ref(businessId, "orders", orderId), { notes, ...onUpdate(uid) });
  });
}

/** Hide an order from the orders list, or bring it back. It still counts in Money. */
export async function setOrderHidden(businessId: string, uid: string, orderId: string, hidden: boolean) {
  await runTransaction(db, async (tx) => {
    const orderRef = ref(businessId, "orders", orderId);
    const order = await tx.get(orderRef);
    if (!order.exists()) throw new Error("This order no longer exists");
    tx.update(orderRef, { hidden: hidden ? true : deleteField(), ...onUpdate(uid) });
  });
}

// ------------------------------------------------------------------ tags

/** A tag as typed, tidied: trimmed, inner spaces collapsed, cut to the longest allowed. */
export function tidyTag(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_TAG_LENGTH).trim();
}

/** One document per tag, whatever its capitals: "Gift" and "gift" are the same tag. */
export function tagDocId(name: string): string {
  return [...tidyTag(name).toLowerCase()].map((c) => (/[a-z0-9]/.test(c) ? c : `_${c.codePointAt(0)!.toString(16)}`)).join("");
}

/** The shop's tags, A to Z. */
export function useOrderTags(businessId: string) {
  return useLiveQuery<OrderTag>(() => query(col(businessId, "orderTags"), limit(500)), [businessId]);
}

/**
 * Add a tag to the shop's list, or find the one already there with the same
 * letters. Returns the name to use, spelt as the list has it.
 */
export async function ensureOrderTag(businessId: string, uid: string, text: string): Promise<string> {
  const name = tidyTag(text);
  if (!name) throw new Error("Type a tag first");
  const tagRef = ref(businessId, "orderTags", tagDocId(name));
  return runTransaction(db, async (tx) => {
    const existing = await tx.get(tagRef);
    if (existing.exists()) return existing.get("name") as string;
    tx.set(tagRef, { name, ...onCreate(uid) });
    return name;
  });
}

/**
 * Put a tag on an order, or take one off. Reads the order's tags afresh, so two
 * quick changes (or two people) never undo each other. Syncs never write tags,
 * so they stay on synced orders too.
 */
export async function changeOrderTag(businessId: string, uid: string, orderId: string, change: { add: string } | { remove: string }) {
  await runTransaction(db, async (tx) => {
    const orderRef = ref(businessId, "orders", orderId);
    const order = await tx.get(orderRef);
    if (!order.exists()) throw new Error("This order no longer exists");
    const now = (order.get("tags") as string[] | undefined) ?? [];
    let next: string[];
    if ("add" in change) {
      const name = tidyTag(change.add);
      if (!name || now.includes(name)) return;
      if (now.length >= MAX_ORDER_TAGS) throw new Error(`An order can have up to ${MAX_ORDER_TAGS} tags`);
      next = [...now, name];
    } else {
      if (!now.includes(change.remove)) return;
      next = now.filter((t) => t !== change.remove);
    }
    tx.update(orderRef, { tags: next.length ? next : deleteField(), ...onUpdate(uid) });
  });
}

export async function orderExists(businessId: string, orderId: string) {
  return (await getDoc(ref(businessId, "orders", orderId))).exists();
}

export type { WithId };
