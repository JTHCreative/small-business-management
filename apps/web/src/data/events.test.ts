import { describe, expect, it } from "vitest";
import type { FoundEvent } from "@sbm/schema";
import { alreadyAdded, datesOnDrop, eventTotals, foundToInput, fromLocalInput, monthGrid, onDay, toLocalInput, totalsByEvent } from "./events";

const order = (status: string, total: number, extra: object = {}) => ({ status: status as never, total, ...extra });
const toDate = (v: unknown) => (v instanceof Date ? v : undefined);

describe("eventTotals", () => {
  it("counts orders and adds up revenue from paid ones", () => {
    expect(eventTotals([order("paid", 2000), order("shipped", 500), order("completed", 300), order("open", 900)])).toEqual({ orders: 4, revenue: 2800 });
  });
  it("leaves out cancelled, refunded, merged and deleted orders", () => {
    const t = eventTotals([
      order("paid", 1000), order("cancelled", 4000), order("refunded", 4000),
      order("paid", 4000, { mergedInto: "other" }), order("paid", 4000, { deletedAt: new Date() }),
    ]);
    expect(t).toEqual({ orders: 1, revenue: 1000 });
  });
  it("is zero for an event with no orders", () => {
    expect(eventTotals([])).toEqual({ orders: 0, revenue: 0 });
  });
  it("groups by event", () => {
    const m = totalsByEvent([
      { ...order("paid", 1000), eventId: "a" }, { ...order("paid", 500), eventId: "a" }, { ...order("open", 700), eventId: "b" }, order("paid", 999),
    ]);
    expect(m.get("a")).toEqual({ orders: 2, revenue: 1500 });
    expect(m.get("b")).toEqual({ orders: 1, revenue: 0 });
    expect(m.size).toBe(2);
  });
});

describe("monthGrid", () => {
  it("fills whole Sunday-first weeks around the month", () => {
    const weeks = monthGrid(2026, 11); // December 2026 starts on a Tuesday
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks[0][0]).toEqual(new Date(2026, 10, 29));
    expect(weeks[0][2]).toEqual(new Date(2026, 11, 1));
    expect(weeks.at(-1)!.at(-1)).toEqual(new Date(2027, 0, 2));
    expect(weeks).toHaveLength(5);
  });
  it("uses six weeks when the month needs them", () => {
    expect(monthGrid(2026, 7)).toHaveLength(6); // August 2026 starts on a Saturday
  });
  it("uses four when February starts on a Sunday", () => {
    expect(monthGrid(2026, 1)).toHaveLength(4);
  });
});

describe("onDay", () => {
  const e = { startsAt: new Date(2026, 5, 14, 9, 0), endsAt: new Date(2026, 5, 16, 17, 0) };
  it("covers every day from start to end, inclusive", () => {
    expect([13, 14, 15, 16, 17].map((d) => onDay(e, new Date(2026, 5, d), toDate))).toEqual([false, true, true, true, false]);
  });
  it("puts an event without an end on its start day only", () => {
    const single = { startsAt: new Date(2026, 5, 14, 23, 30) };
    expect(onDay(single, new Date(2026, 5, 14), toDate)).toBe(true);
    expect(onDay(single, new Date(2026, 5, 15), toDate)).toBe(false);
  });
  it("puts an event with no date (TBD) on no day", () => {
    expect(onDay({ startsAt: undefined }, new Date(2026, 5, 14), toDate)).toBe(false);
  });
  it("ignores an end before the start", () => {
    expect(onDay({ startsAt: new Date(2026, 5, 14), endsAt: new Date(2026, 5, 10) }, new Date(2026, 5, 12), toDate)).toBe(false);
  });
});

describe("date-time inputs", () => {
  it("round-trips a local date and time", () => {
    const d = new Date(2026, 11, 5, 9, 7);
    expect(toLocalInput(d)).toBe("2026-12-05T09:07");
    expect(fromLocalInput("2026-12-05T09:07")).toEqual(d);
  });
  it("treats empty or invalid input as no date", () => {
    expect(fromLocalInput("")).toBeUndefined();
    expect(fromLocalInput("nonsense")).toBeUndefined();
  });
});

describe("datesOnDrop", () => {
  it("gives a TBD event a 9am start on the day it is dropped on, and no end", () => {
    expect(datesOnDrop({}, new Date(2026, 5, 14), toDate)).toEqual({ startsAt: new Date(2026, 5, 14, 9, 0) });
  });
  it("moves a dated event whole, keeping its times of day and its length", () => {
    const e = { startsAt: new Date(2026, 5, 14, 10, 30), endsAt: new Date(2026, 5, 16, 17, 0) };
    expect(datesOnDrop(e, new Date(2026, 6, 1), toDate)).toEqual({ startsAt: new Date(2026, 6, 1, 10, 30), endsAt: new Date(2026, 6, 3, 17, 0) });
  });
  it("keeps a single-moment event single", () => {
    expect(datesOnDrop({ startsAt: new Date(2026, 5, 14, 18, 0) }, new Date(2026, 5, 20), toDate)).toEqual({ startsAt: new Date(2026, 5, 20, 18, 0) });
  });
});

describe("events found on the web", () => {
  const found = (over: Partial<FoundEvent> = {}): FoundEvent => ({ name: "Winter Fair", location: "Hall", startDay: "2027-01-09", endDay: null, startTime: "10:00", endTime: "16:00",
    dateNote: null, boothFee: "$50", applyBy: null, vendors: "open", summary: null, url: "https://fair.example/winter", ...over });
  it("keeps the days and times given, and puts the fee and link in the notes", () => {
    expect(foundToInput(found())).toEqual({ name: "Winter Fair", location: "Hall", startsAt: new Date(2027, 0, 9, 10, 0), endsAt: new Date(2027, 0, 9, 16, 0),
      notes: "Booth fee: $50\nFound at: https://fair.example/winter" });
  });
  it("fills in missing times, and leaves an event with no day TBD", () => {
    expect(foundToInput(found({ startTime: null, endTime: null }))).toMatchObject({ startsAt: new Date(2027, 0, 9, 9, 0), endsAt: undefined });
    expect(foundToInput(found({ endDay: "2027-01-10", endTime: null }))).toMatchObject({ endsAt: new Date(2027, 0, 10, 17, 0) });
    expect(foundToInput(found({ startDay: null }))).toMatchObject({ startsAt: undefined, endsAt: undefined });
  });
  it("never ends before it starts", () => {
    expect(foundToInput(found({ startTime: "18:00", endTime: "02:00" })).endsAt).toBeUndefined();
  });
  it("knows which are already in the list", () => {
    const mine = [{ name: "winter fair ", startsAt: new Date(2027, 0, 9, 8, 0) as never }];
    expect(alreadyAdded(found(), mine, toDate)).toBe(true);
    expect(alreadyAdded(found({ startDay: "2028-01-08" }), mine, toDate)).toBe(false);
    expect(alreadyAdded(found({ startDay: null }), [{ name: "Winter Fair" }], toDate)).toBe(true);
  });
});
