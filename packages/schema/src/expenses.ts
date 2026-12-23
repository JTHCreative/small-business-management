import { z } from "zod";
import { money } from "./common";

/*
 * Expenses, shaped after the business's financial planner: pin orders from a
 * manufacturer (pins, molds, back stamps, shipping, customs), supplies bought in
 * packs (pin backs, bags, mailers, cards), one-time tools, and running costs
 * (ads, subscriptions, postage, pin boards, donations).
 */

/** The expense categories every business starts with, so the totals line up with the planner. Kept in code, not in the database. */
export const EXPENSE_CATEGORIES = [
  { id: "pin-production", name: "Pin production", hint: "Pin orders from your manufacturers: the pins, molds, back stamps, screen printing, shipping and customs." },
  { id: "packaging", name: "Packaging supplies", hint: "Pin backs, cello bags, boxes and mailers, filler, labels, thank-you and register cards." },
  { id: "backing-cards", name: "Backing cards", hint: "Printed backing cards, or cardstock and ink for homemade ones." },
  { id: "stickers", name: "Sticker production", hint: "Everything for making stickers: the Cricut (once), sticker paper, ink and laminate sheets." },
  { id: "tools", name: "Tools and equipment", hint: "One-time buys: paper trimmer, corner rounder, logo stamp, light box." },
  { id: "postage", name: "Postage", hint: "Shipping labels to customers." },
  { id: "ads", name: "Ads and marketing", hint: "Ads, promotions, samples given away." },
  { id: "subscriptions", name: "Website and subscriptions", hint: "Website, domain, apps and other monthly bills." },
  { id: "pin-boards", name: "Pin boards", hint: "Printful canvases and frames, or your own canvas and frames." },
  { id: "donations", name: "Donations", hint: "The share of sales given to the SPCA." },
  { id: "other-expenses", name: "Other", hint: "Anything else the business paid for." },
] as const;
export type ExpenseCategoryId = (typeof EXPENSE_CATEGORIES)[number]["id"];
export const isBuiltInExpenseCategory = (id: string | undefined): id is ExpenseCategoryId => EXPENSE_CATEGORIES.some((c) => c.id === id);

/** One design on a pin order. Mold, back stamp and screen print are one-time setup for that design. */
export const pinOrderLine = z.object({
  /** The product (pin) in inventory, when it is there. */
  productId: z.string().optional(),
  name: z.string().min(1).max(200),
  quantity: z.number().int().positive(),
  /** Price per pin, before setup and shipping. */
  unitCost: money,
  mold: money.optional(),
  backStamp: money.optional(),
  screenPrint: money.optional(),
});
export type PinOrderLine = z.infer<typeof pinOrderLine>;

/** An order of pins from one manufacturer. Shipping, customs and tax are shared across its pins by count. */
export const pinOrder = z.object({
  manufacturer: z.string().min(1).max(200),
  lines: z.array(pinOrderLine).min(1).max(30),
  shipping: money.optional(),
  customs: money.optional(),
  salesTax: money.optional(),
});
export type PinOrder = z.infer<typeof pinOrder>;

/** Something bought in a pack: what the price covers, so a cost per unit can be worked out. */
export const supply = z.object({
  /** How many units the price paid covers (70 pin backs, 100 mailers, 300 sheets). */
  units: z.number().int().positive(),
  /** What one unit is, for showing "per pin back". */
  unitName: z.string().max(60).optional(),
});
export type Supply = z.infer<typeof supply>;

const n = (v: number | undefined) => v ?? 0;
const setupOf = (l: PinOrderLine) => n(l.mold) + n(l.backStamp) + n(l.screenPrint);

/** What a pin order costs in all, in minor units. */
export function pinOrderTotal(o: Pick<PinOrder, "lines" | "shipping" | "customs" | "salesTax">): number {
  const lines = o.lines.reduce((t, l) => t + l.quantity * l.unitCost + setupOf(l), 0);
  return lines + n(o.shipping) + n(o.customs) + n(o.salesTax);
}

export type PinLineCost = {
  name: string; productId?: string; quantity: number;
  /** One-time setup for this design on this order (mold, back stamp, screen print). */
  setup: number;
  /** Cost of each pin without setup: its price plus its share of shipping, customs and tax. What a reorder costs per pin. */
  perPin: number;
  /** Cost of each pin on this order, setup included. */
  perPinWithSetup: number;
};

/**
 * Cost per pin for each design on an order. Shipping, customs and tax are split
 * across every pin on the order by count; setup stays with its own design.
 * Amounts are minor units, unrounded.
 */
export function pinLineCosts(o: Pick<PinOrder, "lines" | "shipping" | "customs" | "salesTax">): PinLineCost[] {
  const pins = o.lines.reduce((t, l) => t + l.quantity, 0);
  const sharedPerPin = pins ? (n(o.shipping) + n(o.customs) + n(o.salesTax)) / pins : 0;
  return o.lines.map((l) => {
    const perPin = l.unitCost + sharedPerPin;
    const setup = setupOf(l);
    return { name: l.name, productId: l.productId, quantity: l.quantity, setup, perPin, perPinWithSetup: perPin + setup / l.quantity };
  });
}

/** Cost of one unit of a supply, in minor units, unrounded. */
export const costPerUnit = (amount: number, s: Pick<Supply, "units">) => amount / s.units;
