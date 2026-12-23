import { z } from "zod";
import { audit, timestamp } from "./common";

/** businesses/{b}/events/{eventId}: a craft fair, a pop-up, a market day. Orders point at it with `eventId`. */
export const event = z.object({
  name: z.string().min(1).max(200),
  location: z.string().max(300).optional(),
  /** Omit while the date is not known yet ("TBD"): the event waits in the list until it is dragged onto a day. */
  startsAt: timestamp.optional(),
  /** Omit for a single-moment event; the calendar then shows it on its start day. Only with a start. */
  endsAt: timestamp.optional(),
  notes: z.string().max(5000).optional(),
  ...audit,
});
export type ShopEvent = z.infer<typeof event>;

/** How far, in miles, and how many months ahead a "Find events" search may look. */
export const FIND_MILES = [10, 25, 50, 100] as const;
export const FIND_MONTHS = [1, 3, 6, 12] as const;

/** What the app sends to the `findEvents` function. */
export const findEventsInput = z.object({
  businessId: z.string().min(1).max(200).regex(/^[^/]+$/),
  /** A zip code or a town, as typed. */
  place: z.string().trim().min(2).max(100),
  miles: z.number().refine((n) => (FIND_MILES as readonly number[]).includes(n)),
  months: z.number().refine((n) => (FIND_MONTHS as readonly number[]).includes(n)),
});
export type FindEventsInput = z.infer<typeof findEventsInput>;

/** An event the assistant found on the web. Not stored: adding one makes an ordinary event. Days are YYYY-MM-DD, times HH:MM, both local to the event. */
export type FoundEvent = {
  name: string;
  location: string | null;
  startDay: string | null;
  endDay: string | null;
  startTime: string | null;
  endTime: string | null;
  /** What the page says about dates when there is no exact day, e.g. "first Saturday of each month". */
  dateNote: string | null;
  boothFee: string | null;
  applyBy: string | null;
  vendors: "open" | "closed" | "unknown";
  summary: string | null;
  /** The page it was found on, always one the search really returned. */
  url: string;
};
/** `place` is how the search read what was typed, e.g. "Portland, Oregon". */
export type FindEventsResult = { place: string; events: FoundEvent[] };
