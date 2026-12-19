import { Timestamp, deleteDoc, deleteField, getDocs, limit, orderBy, query, runTransaction, setDoc, updateDoc, where, writeBatch } from "firebase/firestore";
import type { Order, ShopEvent } from "@sbm/schema";
import { db } from "../lib/firebase";
import { col, compact, newId, onCreate, onUpdate, ref } from "./common";
import { useLiveDoc, useLiveQuery } from "./useLive";

// ------------------------------------------------------------------ reading

export function useEvents(businessId: string) {
  return useLiveQuery<ShopEvent>(() => query(col(businessId, "events"), orderBy("startsAt", "desc"), limit(500)), [businessId]);
}
export function useEvent(businessId: string, id: string) {
  return useLiveDoc<ShopEvent>(() => ref(businessId, "events", id), [businessId, id]);
}
/** The orders linked to one event. */
export function useEventOrders(businessId: string, eventId: string) {
  return useLiveQuery<Order>(() => query(col(businessId, "orders"), where("eventId", "==", eventId), orderBy("placedAt", "desc"), limit(1000)), [businessId, eventId]);
}
/** Every order linked to any event, for the totals on the events list and calendar. */
export function useLinkedOrders(businessId: string) {
  return useLiveQuery<Order>(() => query(col(businessId, "orders"), where("eventId", ">", ""), limit(5000)), [businessId]);
}

// ------------------------------------------------------------------ totals

export type EventTotals = { orders: number; revenue: number };
export const NO_TOTALS: EventTotals = { orders: 0, revenue: 0 };

/** Statuses that are a sale: money has been taken. An unpaid order counts as an order, not as revenue. */
const SOLD = new Set<Order["status"]>(["paid", "shipped", "completed"]);
/** Statuses that are not a sale and never will be. */
const VOID = new Set<Order["status"]>(["cancelled", "refunded"]);

/**
 * What an event brought in. `orders` is every live order linked to it (unpaid
 * ones included); `revenue` is the total of the ones that are paid. Cancelled
 * and refunded orders, merged copies of another order, and deleted orders count
 * for neither.
 */
export function eventTotals(orders: Pick<Order, "status" | "total" | "mergedInto" | "deletedAt">[]): EventTotals {
  let count = 0, revenue = 0;
  for (const o of orders) {
    if (o.deletedAt || o.mergedInto || VOID.has(o.status)) continue;
    count += 1;
    if (SOLD.has(o.status)) revenue += o.total;
  }
  return { orders: count, revenue };
}

/** Totals for every event at once, from the orders linked to any of them. */
export function totalsByEvent(orders: (Pick<Order, "status" | "total" | "mergedInto" | "deletedAt"> & { eventId?: string })[]): Map<string, EventTotals> {
  const grouped = new Map<string, typeof orders>();
  for (const o of orders) if (o.eventId) grouped.set(o.eventId, [...(grouped.get(o.eventId) ?? []), o]);
  return new Map([...grouped].map(([id, os]) => [id, eventTotals(os)]));
}

// ------------------------------------------------------------------ calendar

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** The weeks (Sunday first) a month calendar shows, with the days of the neighbouring months that fill them. */
export function monthGrid(year: number, month: number): Date[][] {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - first.getDay());
  const weeks = Math.ceil((first.getDay() + new Date(year, month + 1, 0).getDate()) / 7);
  return Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, d) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + d)));
}

/** Whether an event is on a given calendar day: from its start day to its end day, or just its start day. */
export function onDay<T extends { startsAt: unknown; endsAt?: unknown }>(e: T, day: Date, toDate: (v: unknown) => Date | undefined): boolean {
  const start = toDate(e.startsAt);
  if (!start) return false;
  const end = toDate(e.endsAt) ?? start;
  const d = startOfDay(day).getTime();
  return startOfDay(start).getTime() <= d && d <= startOfDay(end < start ? start : end).getTime();
}

// ------------------------------------------------------------------ date-time inputs

const pad = (n: number) => String(n).padStart(2, "0");
/** A date as an `<input type="datetime-local">` value, in local time. */
export const toLocalInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
/** An `<input type="datetime-local">` value as a date; undefined when empty or not a date. */
export function fromLocalInput(v: string): Date | undefined {
  if (!v) return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

// ------------------------------------------------------------------ writing

export type EventInput = { name: string; location?: string; startsAt: Date; endsAt?: Date; notes?: string };

export async function createEvent(businessId: string, uid: string, input: EventInput): Promise<string> {
  const id = newId(businessId, "events");
  await setDoc(ref(businessId, "events", id), {
    ...compact({ name: input.name, location: input.location, notes: input.notes }),
    startsAt: Timestamp.fromDate(input.startsAt),
    ...(input.endsAt ? { endsAt: Timestamp.fromDate(input.endsAt) } : {}),
    ...onCreate(uid),
  });
  return id;
}

export async function updateEvent(businessId: string, uid: string, id: string, input: EventInput) {
  await updateDoc(ref(businessId, "events", id), {
    name: input.name, location: input.location ?? "", notes: input.notes ?? "",
    startsAt: Timestamp.fromDate(input.startsAt),
    endsAt: input.endsAt ? Timestamp.fromDate(input.endsAt) : deleteField(),
    ...onUpdate(uid),
  });
}

/** Deletes an event and unlinks its orders, so none keeps pointing at something that is gone. */
export async function deleteEvent(businessId: string, uid: string, id: string) {
  const linked = await getDocs(query(col(businessId, "orders"), where("eventId", "==", id)));
  for (let i = 0; i < linked.docs.length; i += 400) {
    const batch = writeBatch(db);
    linked.docs.slice(i, i + 400).forEach((d) => batch.update(d.ref, { eventId: deleteField(), ...onUpdate(uid) }));
    await batch.commit();
  }
  await deleteDoc(ref(businessId, "events", id));
}

/** Link an order to an event, or pass null to unlink it. Works on synced orders: syncs never touch it. */
export async function setOrderEvent(businessId: string, uid: string, orderId: string, eventId: string | null) {
  await runTransaction(db, async (tx) => {
    const orderRef = ref(businessId, "orders", orderId);
    if (!(await tx.get(orderRef)).exists()) throw new Error("This order no longer exists");
    tx.update(orderRef, { eventId: eventId ?? deleteField(), ...onUpdate(uid) });
  });
}
