import { z } from "zod";
import { audit, currency, money, synced } from "./common";

export const PRODUCT_STATUSES = ["draft", "active", "archived"] as const;

/** businesses/{b}/products/{productId} */
export const product = z.object({
  name: z.string().min(1).max(200),
  status: z.enum(PRODUCT_STATUSES),
  description: z.string().optional(),
  category: z.string().optional(),
  imagePaths: z.array(z.string()).optional(),
  ...synced,
  ...audit,
});
export type Product = z.infer<typeof product>;

/** businesses/{b}/variants/{variantId}. A product has one or more variants; each is something you can count and sell. */
export const variant = z.object({
  productId: z.string().min(1),
  sku: z.string().min(1).max(100),
  name: z.string().optional(),
  price: money.min(0),
  cost: money.optional(),
  currency,
  /** Id of this variant on each sales channel, e.g. { square: "...", etsy: "..." }. */
  externalIds: z.record(z.string(), z.string()).optional(),
  ...synced,
  ...audit,
});
export type Variant = z.infer<typeof variant>;

/** businesses/{b}/locations/{locationId} */
export const location = z.object({
  name: z.string().min(1).max(200),
  ...synced,
  ...audit,
});
export type Location = z.infer<typeof location>;

/** businesses/{b}/stockLevels/{variantId}_{locationId} */
export const stockLevel = z.object({
  variantId: z.string(),
  locationId: z.string(),
  productId: z.string().optional(),
  quantity: z.number().int(),
  reorderPoint: z.number().int().optional(),
  ...synced,
  ...audit,
});
export type StockLevel = z.infer<typeof stockLevel>;
export const stockLevelId = (variantId: string, locationId: string) => `${variantId}_${locationId}`;

export const STOCK_REASONS = ["sale", "restock", "adjustment", "return", "transfer", "damage"] as const;

/** businesses/{b}/stockMovements/{movementId}: append-only ledger. */
export const stockMovement = z.object({
  variantId: z.string(),
  locationId: z.string(),
  delta: z.number().int().refine((n) => n !== 0, "delta cannot be zero"),
  reason: z.enum(STOCK_REASONS),
  orderId: z.string().optional(),
  note: z.string().optional(),
  ...synced,
  ...audit,
});
export type StockMovement = z.infer<typeof stockMovement>;
