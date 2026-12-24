import { z } from "zod";
import { audit, currency, money, synced } from "./common";

export const PRODUCT_STATUSES = ["draft", "active", "archived"] as const;

/** The icons a group can wear. The app maps each name to a drawing; keep this list and the app's in step. */
export const GROUP_ICONS = [
  "package", "tag", "pin", "sticker", "layers", "shirt", "gem", "palette", "brush", "scissors", "coffee", "cookie", "flower",
  "gift", "heart", "star", "book", "candy", "paw", "leaf", "music", "camera", "gamepad", "hammer", "sparkles",
] as const;
export type GroupIcon = (typeof GROUP_ICONS)[number];

/** businesses/{b}/groups/{tagId}: an inventory tag (pins, boards, stickers…), shown with its icon. A product can wear several. Stored as "groups" from when a product had one. */
export const productGroup = z.object({
  name: z.string().min(1).max(100),
  icon: z.enum(GROUP_ICONS),
  ...audit,
});
export type ProductGroup = z.infer<typeof productGroup>;

/** businesses/{b}/products/{productId} */
export const product = z.object({
  name: z.string().min(1).max(200),
  status: z.enum(PRODUCT_STATUSES),
  description: z.string().optional(),
  category: z.string().optional(),
  /** The inventory tags this product wears (ids in the groups collection). Set by hand; syncs leave them alone. */
  tagIds: z.array(z.string()).max(30).optional(),
  /** Before tags: the one group a product was filed under. Read as its only tag until the product is next saved. */
  groupId: z.string().optional(),
  /** The one manufacturer that makes this pin. Set from its pin orders or by hand; syncs leave it alone. */
  manufacturer: z.string().max(200).optional(),
  /** What making one costs, and packing and posting one, typed on the Expenses tab in place of what is worked out. Syncs leave them alone. */
  madeCost: z.number().int().min(0).optional(),
  packingCost: z.number().int().min(0).optional(),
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
  /** The place it is kept, chosen by hand on the Inventory page. Syncs leave it alone. Unset: wherever its stock counts are. */
  locationId: z.string().optional(),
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
