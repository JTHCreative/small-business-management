import { z } from "zod";

/** Firestore Timestamp (client or Admin SDK) or a JS Date. */
export const timestamp = z.custom<Date | { toMillis(): number }>(
  (v) => v instanceof Date || (typeof v === "object" && v !== null && typeof (v as any).toMillis === "function"),
  "expected a Firestore Timestamp or Date",
);

/** Money: integer minor units (cents). Never a float. */
export const money = z.number().int();
export const currency = z.string().regex(/^[A-Z]{3}$/);
/** Date-only value, YYYY-MM-DD. */
export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const SOURCES = ["manual", "square", "etsy", "meta"] as const;
export const source = z.enum(SOURCES);

/** Fields every document carries. createdBy/updatedBy are a uid or `system:<connector>`. */
export const audit = {
  createdAt: timestamp,
  updatedAt: timestamp,
  createdBy: z.string(),
  updatedBy: z.string(),
  deletedAt: timestamp.optional(),
};

/** Fields on records that can come from a connector. Doc id is `{source}_{externalId}` when synced. */
export const synced = {
  source: source.default("manual"),
  externalId: z.string().optional(),
  syncedAt: timestamp.optional(),
};

/** Document id for a synced record, so repeat syncs overwrite instead of duplicating. */
export function syncedDocId(src: Exclude<(typeof SOURCES)[number], "manual">, externalId: string): string {
  return `${src}_${externalId}`;
}
