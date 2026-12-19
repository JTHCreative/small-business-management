import { z } from "zod";
import { audit, timestamp } from "./common";

/** businesses/{b}/events/{eventId}: a craft fair, a pop-up, a market day. Orders point at it with `eventId`. */
export const event = z.object({
  name: z.string().min(1).max(200),
  location: z.string().max(300).optional(),
  startsAt: timestamp,
  /** Omit for a single-moment event; the calendar then shows it on its start day. */
  endsAt: timestamp.optional(),
  notes: z.string().max(5000).optional(),
  ...audit,
});
export type ShopEvent = z.infer<typeof event>;
