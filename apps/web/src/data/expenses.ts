import { useMemo } from "react";
import { deleteField, getDocs, limit, orderBy, query, runTransaction, setDoc, updateDoc, where, writeBatch } from "firebase/firestore";
import {
  EXPENSE_CATEGORIES, pinLineCosts, pinOrderTotal, type Category, type PinOrder, type Supply, type Transaction,
} from "@sbm/schema";
import { db } from "../lib/firebase";
import { col, newId, onCreate, onUpdate, ref, type WithId } from "./common";
import { periodRange, type Period } from "./money";
import { useLiveQuery } from "./useLive";

/** What an expense is, which decides the form and what is worked out from it. */
export type ExpenseKind = "pinOrder" | "supply" | "other";
export const kindOf = (e: Pick<Transaction, "pinOrder" | "supply">): ExpenseKind => (e.pinOrder ? "pinOrder" : e.supply ? "supply" : "other");

export type ExpenseCategory = { id: string; name: string; hint?: string; custom?: boolean };

/** The built-in categories from the planner, then any the business added itself. */
export function expenseCategories(custom: WithId<Category>[]): ExpenseCategory[] {
  const own = custom.filter((c) => c.kind === "expense" && !c.deletedAt && !EXPENSE_CATEGORIES.some((b) => b.id === c.id))
    .sort((a, b) => a.name.localeCompare(b.name)).map((c) => ({ id: c.id, name: c.name, custom: true }));
  return [...EXPENSE_CATEGORIES.map((c) => ({ id: c.id, name: c.name, hint: c.hint })), ...own];
}

/** Every expense in a period, newest first. */
export function useExpenses(businessId: string, p: Period) {
  const { from, to } = periodRange(p);
  const state = useLiveQuery<Transaction>(
    () => query(col(businessId, "transactions"), where("type", "==", "expense"), where("date", ">=", from), where("date", "<=", to), orderBy("date", "desc"), limit(1000)),
    [businessId, from, to],
  );
  return useMemo(() => (state.status !== "ready" ? state : { status: "ready" as const, data: state.data.filter((e) => !e.deletedAt) }), [state]);
}

/** Every pin order ever recorded, newest first: what the pin costs table is built from. */
export function usePinOrders(businessId: string) {
  const state = useLiveQuery<Transaction>(
    () => query(col(businessId, "transactions"), where("type", "==", "expense"), where("categoryId", "==", "pin-production"), limit(1000)),
    [businessId],
  );
  return useMemo(() => (state.status !== "ready" ? state : {
    status: "ready" as const,
    data: state.data.filter((e) => !e.deletedAt && e.pinOrder).sort((a, b) => b.date.localeCompare(a.date)),
  }), [state]);
}

export type ExpenseInput = {
  date: string;
  description: string;
  categoryId: string;
  vendor?: string;
  /** Ignored for a pin order, whose amount is its total. */
  amount: number;
  pinOrder?: PinOrder;
  supply?: Supply;
};

/** The amount an expense is saved with: a pin order's total, otherwise what was typed. */
export const expenseAmount = (input: Pick<ExpenseInput, "amount" | "pinOrder">) => (input.pinOrder ? pinOrderTotal(input.pinOrder) : input.amount);

/**
 * Record an expense, or (owners) change one. Fields an expense no longer has
 * (a supply turned into an ordinary expense, say) are removed.
 */
export async function saveExpense(businessId: string, uid: string, currency: string, input: ExpenseInput, id?: string) {
  const data = {
    type: "expense" as const,
    amount: expenseAmount(input),
    date: input.date,
    description: input.description.trim(),
    categoryId: input.categoryId,
    currency,
  };
  if (!id) {
    await setDoc(ref(businessId, "transactions", newId(businessId, "transactions")), {
      ...data,
      ...(input.vendor?.trim() ? { vendor: input.vendor.trim() } : {}),
      ...(input.pinOrder ? { pinOrder: clean(input.pinOrder) } : {}),
      ...(input.supply ? { supply: clean(input.supply) } : {}),
      ...onCreate(uid),
    });
    return;
  }
  await runTransaction(db, async (tx) => {
    tx.update(ref(businessId, "transactions", id), {
      ...data,
      vendor: input.vendor?.trim() ? input.vendor.trim() : deleteField(),
      pinOrder: input.pinOrder ? clean(input.pinOrder) : deleteField(),
      supply: input.supply ? clean(input.supply) : deleteField(),
      ...onUpdate(uid),
    });
  });
}

/** Firestore rejects undefined; drop it at every depth. */
function clean<T>(v: T): T {
  if (Array.isArray(v)) return v.map(clean) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== "").map(([k, x]) => [k, clean(x)])) as T;
  return v;
}

/**
 * After a pin order: each pin on it is made by this manufacturer (one per pin),
 * and, when asked, each of its variants costs what a reorder of it would cost
 * per pin (setup left out, as the planner counts setup once).
 */
export async function applyPinOrder(businessId: string, uid: string, order: PinOrder, updateCosts: boolean) {
  const costs = pinLineCosts(order).filter((l) => l.productId);
  if (costs.length === 0) return;
  const batch = writeBatch(db);
  for (const l of costs) {
    batch.update(ref(businessId, "products", l.productId!), { manufacturer: order.manufacturer.trim(), ...onUpdate(uid) });
    if (updateCosts) {
      const variants = await getDocs(query(col(businessId, "variants"), where("productId", "==", l.productId)));
      variants.docs.forEach((v) => batch.update(v.ref, { cost: Math.round(l.perPin), ...onUpdate(uid) }));
    }
  }
  await batch.commit();
}

export type PinCostEdit = { /** Undefined leaves it as it is; null goes back to what is worked out. */ madeCost?: number | null; packingCost?: number | null };

/** Type over what pins cost to make or to send, all in one go. Keyed by product. */
export async function savePinCosts(businessId: string, uid: string, edits: Map<string, PinCostEdit>) {
  const batch = writeBatch(db);
  for (const [productId, edit] of edits) {
    const data = Object.fromEntries(Object.entries(edit).filter(([, v]) => v !== undefined).map(([k, v]) => [k, v ?? deleteField()]));
    if (Object.keys(data).length) batch.update(ref(businessId, "products", productId), { ...data, ...onUpdate(uid) });
  }
  await batch.commit();
}

/** What packing and posting one pin sold costs (owners set it on the Expenses tab); null clears it. */
export async function setPackingPerPin(businessId: string, uid: string, amount: number | null) {
  await updateDoc(ref(businessId), { "costs.packingPerPin": amount === null ? deleteField() : amount, ...onUpdate(uid) });
}

/** Each pin's manufacturer, cost per pin and setup, from its most recent pin order. */
export type PinCostRow = {
  productId?: string; name: string; manufacturer: string;
  /** Pins of this design ordered across every order. */
  ordered: number;
  /** Setup paid for this design across every order (molds, back stamps, screen printing). */
  setup: number;
  /** Cost per pin on the most recent order, without setup. */
  perPin: number;
  lastOrdered: string;
};

export function pinCostRows(orders: WithId<Transaction>[]): PinCostRow[] {
  const rows = new Map<string, PinCostRow>();
  // A line not matched to Inventory joins a matched line of the same name on another order, so a pin is one row.
  const named = new Map<string, string>();
  for (const o of orders) for (const l of o.pinOrder?.lines ?? []) if (l.productId) named.set(l.name.trim().toLowerCase(), l.productId);
  // Oldest first, so the latest order sets the cost per pin and the manufacturer.
  for (const o of [...orders].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!o.pinOrder) continue;
    for (const l of pinLineCosts(o.pinOrder)) {
      const productId = l.productId ?? named.get(l.name.trim().toLowerCase());
      const key = productId ?? `name:${l.name.trim().toLowerCase()}`;
      const cur = rows.get(key);
      rows.set(key, {
        productId, name: cur?.name ?? l.name, manufacturer: o.pinOrder.manufacturer,
        ordered: (cur?.ordered ?? 0) + l.quantity, setup: (cur?.setup ?? 0) + l.setup, perPin: l.perPin, lastOrdered: o.date,
      });
    }
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
}
