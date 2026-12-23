import { useMemo } from "react";
import { Timestamp, deleteDoc, deleteField, getDocs, limit, orderBy, query, runTransaction, setDoc, updateDoc, where, writeBatch } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import type { FindEventsInput, FindEventsResult, FoundEvent, Order, ShopEvent } from "@sbm/schema";
import { db, functions } from "../lib/firebase";
import { col, compact, newId, onCreate, onUpdate, ref } from "./common";
import { useLiveDoc, useLiveQuery } from "./useLive";

// ------------------------------------------------------------------ reading

/**
 * Every event, newest start first and those with no date yet (TBD) last. Sorted
 * here, not by the query: a query sorted on startsAt would leave out every event
 * that has none.
 */
export function useEvents(businessId: string) {
  const state = useLiveQuery<ShopEvent>(() => query(col(businessId, "events"), limit(500)), [businessId]);
  return useMemo(() => (state.status !== "ready" ? state : {
    status: "ready" as const,
    data: [...state.data].sort((a, b) => (toMillis(b.startsAt) ?? -Infinity) - (toMillis(a.startsAt) ?? -Infinity) || a.name.localeCompare(b.name)),
  }), [state]);
}
const toMillis = (v: unknown) => (v instanceof Timestamp ? v.toMillis() : v instanceof Date ? v.getTime() : undefined);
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
export function onDay<T extends { startsAt?: unknown; endsAt?: unknown }>(e: T, day: Date, toDate: (v: unknown) => Date | undefined): boolean {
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

/** No start means the date is still to be decided (TBD); an end needs a start. */
export type EventInput = { name: string; location?: string; startsAt?: Date; endsAt?: Date; notes?: string };

export async function createEvent(businessId: string, uid: string, input: EventInput): Promise<string> {
  const id = newId(businessId, "events");
  await setDoc(ref(businessId, "events", id), {
    ...compact({ name: input.name, location: input.location, notes: input.notes }),
    ...(input.startsAt ? { startsAt: Timestamp.fromDate(input.startsAt) } : {}),
    ...(input.startsAt && input.endsAt ? { endsAt: Timestamp.fromDate(input.endsAt) } : {}),
    ...onCreate(uid),
  });
  return id;
}

export async function updateEvent(businessId: string, uid: string, id: string, input: EventInput) {
  await updateDoc(ref(businessId, "events", id), {
    name: input.name, location: input.location ?? "", notes: input.notes ?? "",
    startsAt: input.startsAt ? Timestamp.fromDate(input.startsAt) : deleteField(),
    endsAt: input.startsAt && input.endsAt ? Timestamp.fromDate(input.endsAt) : deleteField(),
    ...onUpdate(uid),
  });
}

/**
 * Give an event dates (dragged onto a day) or take them away (dragged back to
 * the list, TBD again). `null` clears both.
 */
export async function setEventDates(businessId: string, uid: string, id: string, dates: { startsAt: Date; endsAt?: Date } | null) {
  await updateDoc(ref(businessId, "events", id), {
    startsAt: dates ? Timestamp.fromDate(dates.startsAt) : deleteField(),
    endsAt: dates?.endsAt ? Timestamp.fromDate(dates.endsAt) : deleteField(),
    ...onUpdate(uid),
  });
}

/** The hour a TBD event starts at when first dropped on a day; it can be changed in the event after. */
export const DEFAULT_START_HOUR = 9;

/**
 * Where an event lands when dropped on `day`: a dated event moves whole, keeping
 * its times of day and its length; a TBD one starts at 9am with no end.
 */
export function datesOnDrop(e: { startsAt?: unknown; endsAt?: unknown }, day: Date, toDate: (v: unknown) => Date | undefined): { startsAt: Date; endsAt?: Date } {
  const start = toDate(e.startsAt);
  if (!start) return { startsAt: new Date(day.getFullYear(), day.getMonth(), day.getDate(), DEFAULT_START_HOUR, 0) };
  const startsAt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), start.getHours(), start.getMinutes());
  const end = toDate(e.endsAt);
  return { startsAt, ...(end ? { endsAt: new Date(startsAt.getTime() + (end.getTime() - start.getTime())) } : {}) };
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

/** What one bulk change does to every ticked event. */
export type EventBulkChange = { field: "tbd" } | { field: "location"; location: string } | { field: "delete" };

/**
 * Apply one change to many events. Making them TBD and setting a location go in
 * batches; deleting goes one event at a time, each unlinking its orders first,
 * as deleting a single event does. Returns how many were changed.
 */
export async function bulkEditEvents(businessId: string, uid: string, ids: string[], change: EventBulkChange): Promise<number> {
  if (change.field === "delete") {
    for (const id of ids) await deleteEvent(businessId, uid, id);
    return ids.length;
  }
  for (let i = 0; i < ids.length; i += 400) {
    const batch = writeBatch(db);
    for (const id of ids.slice(i, i + 400)) {
      batch.update(ref(businessId, "events", id), change.field === "tbd"
        ? { startsAt: deleteField(), endsAt: deleteField(), ...onUpdate(uid) }
        : { location: change.location.trim().slice(0, 300), ...onUpdate(uid) });
    }
    await batch.commit();
  }
  return ids.length;
}

// ------------------------------------------------------------------ finding events on the web

const callFind = httpsCallable<FindEventsInput, FindEventsResult>(functions, "findEvents", { timeout: 310_000 });
/** Ask the assistant to search the web for places to sell. Takes a minute or two; rejects with a message `askFailure` can read. */
export const findEvents = async (input: FindEventsInput): Promise<FindEventsResult> => (await callFind(input)).data;

/** A YYYY-MM-DD day as local midnight, so it is the same day wherever it is shown. */
export function dayToDate(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function atTime(day: string, time: string | null, otherwiseHour: number): Date {
  const d = dayToDate(day);
  const [h, min] = time ? time.split(":").map(Number) : [otherwiseHour, 0];
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, min);
}

/**
 * A found event as one of ours. No known day means TBD. Opening time falls back
 * to 9am, as for an event dropped on a day; a last day with no closing time ends
 * at 5pm. The fee, deadline and link go in the notes.
 */
export function foundToInput(f: FoundEvent): EventInput {
  const startsAt = f.startDay ? atTime(f.startDay, f.startTime, DEFAULT_START_HOUR) : undefined;
  const end = f.startDay && (f.endDay || f.endTime) ? atTime(f.endDay ?? f.startDay, f.endTime, 17) : undefined;
  const notes = [
    f.summary,
    f.dateNote && `When: ${f.dateNote}`,
    f.boothFee && `Booth fee: ${f.boothFee}`,
    f.applyBy && `Apply by: ${dayToDate(f.applyBy).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`,
    `Found at: ${f.url}`,
  ].filter(Boolean).join("\n");
  return { name: f.name, location: f.location ?? undefined, startsAt, endsAt: startsAt && end && end > startsAt ? end : undefined, notes: notes.slice(0, 5000) };
}

/** Whether a found event is already in the list: the same name, on the same day (or both without one). */
export function alreadyAdded(f: FoundEvent, events: Pick<ShopEvent, "name" | "startsAt">[], toDate: (v: unknown) => Date | undefined): boolean {
  const day = f.startDay ? dayToDate(f.startDay).toDateString() : undefined;
  return events.some((e) => e.name.trim().toLowerCase() === f.name.trim().toLowerCase() && toDate(e.startsAt)?.toDateString() === day);
}
