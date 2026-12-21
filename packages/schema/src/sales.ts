import { z } from "zod";
import { audit, currency, day, money, synced, timestamp } from "./common";
import { pinOrder, supply } from "./expenses";

export const CHANNELS = ["square", "etsy", "website", "market", "wholesale", "other"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const ORDER_STATUSES = ["open", "paid", "shipped", "completed", "cancelled", "refunded"] as const;

export const MAX_ORDER_TAGS = 20;
export const MAX_TAG_LENGTH = 40;

/** businesses/{b}/orders/{orderId} */
export const order = z.object({
  channel: z.enum(CHANNELS),
  status: z.enum(ORDER_STATUSES),
  currency,
  subtotal: money.optional(),
  discount: money.optional(),
  shipping: money.optional(),
  tax: money.optional(),
  fees: money.optional(),
  total: money,
  placedAt: timestamp,
  customerId: z.string().optional(),
  customerName: z.string().optional(),
  notes: z.string().max(5000).optional(),
  fulfilment: z
    .object({ carrier: z.string().optional(), trackingNumber: z.string().optional(), shippedAt: timestamp.optional() })
    .optional(),
  /** On synced orders: a person chose the status here, so syncs leave it alone. */
  statusSetByHand: z.boolean().optional(),
  /** On synced orders: a person chose the client here, so syncs leave it alone. */
  clientSetByHand: z.boolean().optional(),
  /** Asks the next sync to read this order from its platform again (set by "Follow Square again"). */
  refetch: z.boolean().optional(),
  /** This order is a copy of another (the same sale recorded twice); it does not count as a sale, its fee does. */
  mergedInto: z.string().optional(),
  mergeKind: z.enum(["auto", "hand"]).optional(),
  /** Copies merged into this order. */
  mergedFrom: z.array(z.string()).optional(),
  /** A likely copy of another order, waiting for a person to merge or dismiss. */
  possibleDuplicateOf: z.string().optional(),
  /** Orders a person said are not the same sale: never merged or suggested again. */
  notDuplicateOf: z.array(z.string()).optional(),
  /** The event (craft fair, market…) this order was sold at. Set by hand; syncs leave it alone. */
  eventId: z.string().optional(),
  /** Total quantity across the order's lines. Kept in step with the lines by the syncs and by hand entry. */
  itemCount: z.number().int().nonnegative().optional(),
  /** The distinct items on the order, so lists can show and search them without reading the lines. */
  items: z.array(z.object({ name: z.string(), quantity: z.number().int(), variantId: z.string().optional() })).optional(),
  /** What the orders list filters on: a variant id, or `name:<lowercased name>` for items not linked to inventory. */
  itemKeys: z.array(z.string()).optional(),
  /** Labels a person puts on the order (e.g. "gift", "rush") to group and filter by. Set by hand; syncs leave them alone. */
  tags: z.array(z.string().min(1).max(MAX_TAG_LENGTH)).max(MAX_ORDER_TAGS).optional(),
  /** Hidden from the orders list (and the counts on it) by a person. Still a sale in Money. Syncs leave it alone. */
  hidden: z.boolean().optional(),
  /** Etsy: matches the shop's "sold in person" rule (an Etsy copy of a Square sale). */
  inPerson: z.boolean().optional(),
  ...synced,
  ...audit,
});
export type Order = z.infer<typeof order>;

/** businesses/{b}/orderTags/{tagId}: the shop's list of order tags, offered when tagging and filtering. */
export const orderTag = z.object({
  name: z.string().min(1).max(MAX_TAG_LENGTH),
  ...audit,
});
export type OrderTag = z.infer<typeof orderTag>;

/** businesses/{b}/orders/{orderId}/lines/{lineId} */
export const orderLine = z.object({
  name: z.string().min(1).max(300),
  variantId: z.string().optional(),
  quantity: z.number().int().positive(),
  unitPrice: money,
  discount: money.optional(),
  ...synced,
  ...audit,
});
export type OrderLine = z.infer<typeof orderLine>;

/** businesses/{b}/customers/{customerId} */
export const customer = z.object({
  name: z.string().min(1).max(200),
  email: z.string().optional(),
  phone: z.string().optional(),
  notes: z.string().optional(),
  tags: z.array(z.string()).optional(),
  /** Server-written totals. */
  lifetimeSpend: money.optional(),
  orderCount: z.number().int().optional(),
  ...synced,
  ...audit,
});
export type Customer = z.infer<typeof customer>;

export const TRANSACTION_TYPES = ["income", "expense", "fee", "payout", "refund"] as const;

/** businesses/{b}/transactions/{transactionId} */
export const transaction = z.object({
  type: z.enum(TRANSACTION_TYPES),
  amount: money,
  currency,
  date: day,
  description: z.string().optional(),
  categoryId: z.string().optional(),
  orderId: z.string().optional(),
  /** Sales channel, copied from the order onto entries the server derives from it. */
  channel: z.string().optional(),
  /** Who was paid: the manufacturer, shop or service (Olivia QY, Amazon, GotPrint, Printful). */
  vendor: z.string().max(200).optional(),
  /** On a pin order: the pins, their setup, shipping and customs. The amount is their total. */
  pinOrder: pinOrder.optional(),
  /** On a supply bought in a pack: how many units the amount covers. */
  supply: supply.optional(),
  /** True on entries the server keeps in step with an order. People cannot create, edit or delete these. */
  auto: z.boolean().optional(),
  ...synced,
  ...audit,
});
export type Transaction = z.infer<typeof transaction>;

/** businesses/{b}/categories/{categoryId} */
export const category = z.object({
  name: z.string().min(1).max(100),
  kind: z.enum(["income", "expense"]),
  ...audit,
});
export type Category = z.infer<typeof category>;
