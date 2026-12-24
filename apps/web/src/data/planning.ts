import { isSale, type Order, type Product } from "@sbm/schema";
import type { PinCostRow } from "./expenses";
import { tagIdsOf, type CatalogRow } from "./inventory";

/**
 * Expense categories that are not shared across everything sold: the first four
 * are already counted product by product (pin orders, and packing and postage), and
 * the last two are what stickers and pin boards cost to make.
 */
const COUNTED_ELSEWHERE = new Set(["pin-production", "packaging", "backing-cards", "postage", "stickers", "pin-boards"]);

/** The period's running costs (ads, subscriptions, tools, the business's own categories…), largest first. */
export function runningCosts(byCategory: Record<string, number>): { id: string; amount: number }[] {
  return Object.entries(byCategory).filter(([id, amount]) => amount > 0 && !COUNTED_ELSEWHERE.has(id))
    .map(([id, amount]) => ({ id, amount })).sort((a, b) => b.amount - a.amount);
}

export const PRODUCT_TYPES = [
  { value: "pins", label: "Pins" }, { value: "boards", label: "Pin boards" }, { value: "stickers", label: "Stickers" },
] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number]["value"];

/** Boards are looked for first, since "pin board" also says "pin". */
export function typeFromWords(words: string[]): ProductType | undefined {
  const text = words.join(" | ");
  return /\bboards?\b|pinboard/i.test(text) ? "boards" : /sticker/i.test(text) ? "stickers" : /\bpins?\b/i.test(text) ? "pins" : undefined;
}

/** What a product is: from its inventory tags, else its category, else its name. */
export function productTypeOf(product: Pick<Product, "name" | "category" | "tagIds" | "groupId">, tagNames: Map<string, string>): ProductType | undefined {
  return typeFromWords(tagIdsOf(product).map((t) => tagNames.get(t) ?? "")) ?? typeFromWords([product.category ?? ""]) ?? typeFromWords([product.name]);
}

type SoldOrder = Pick<Order, "status" | "itemCount" | "items" | "mergedInto" | "deletedAt">;
export const isCounted = (o: Pick<Order, "status" | "mergedInto" | "deletedAt">) => isSale(o.status) && !o.mergedInto && !o.deletedAt;

/** Items on orders that count as sales. A merged copy is the same sale as another order, so it is left out. */
export function itemsSold(orders: SoldOrder[]): number {
  return orders.filter(isCounted).reduce((n, o) => n + (o.itemCount ?? 1), 0);
}

/** Of those, how many were of one type. Items not linked to Inventory go by their name. */
export function soldOfType(orders: SoldOrder[], type: ProductType, typeOfVariant: Map<string, ProductType | undefined>): number {
  return orders.filter(isCounted).flatMap((o) => o.items ?? [])
    .filter((i) => (i.variantId && typeOfVariant.has(i.variantId) ? typeOfVariant.get(i.variantId) : typeFromWords([i.name])) === type)
    .reduce((n, i) => n + i.quantity, 0);
}

export type PlanAssumptions = {
  /** Packing and posting one item sold. */
  packing: number;
  /** Running costs to cover, and the number of items they are shared across. */
  running: number;
  items: number;
  /** Share of a sale the platforms keep, 0 to 1. */
  feeRate: number;
  /** Share of the price to keep as profit, 0 to 1. */
  margin: number;
};

/** What making one costs, and where that came from: its pin orders, the cost typed in Inventory, or the average for its type. */
export type MakeCost = { made: number; setup: number; from: "pinOrder" | "inventory" | "average" };

export type ProductPlan = {
  /** The full cost of one sold, in minor units, unrounded. */
  running: number; cost: number;
  /** The price that covers the cost and the platform's fee with nothing left over. Undefined when fees take everything. */
  breakEven?: number;
  /** The price that also leaves the target margin, rounded up to the next 50 cents. Undefined when no price can. */
  suggested?: number;
  /** At today's price, after fees. */
  profit: number;
  margin?: number;
};

export function planProduct(make: Pick<MakeCost, "made" | "setup">, price: number, a: PlanAssumptions): ProductPlan {
  const running = a.items > 0 ? a.running / a.items : 0;
  const cost = make.made + make.setup + a.packing + running;
  const keeps = 1 - a.feeRate;
  const profit = price * keeps - cost;
  return {
    running, cost, profit,
    breakEven: keeps > 0 ? Math.ceil(cost / keeps) : undefined,
    suggested: keeps - a.margin > 0 ? Math.ceil(cost / (keeps - a.margin) / 50) * 50 : undefined,
    margin: price ? profit / price : undefined,
  };
}

export type PlanRow = { key: string; name: string; productId: string; variantId: string; price: number; /** Undefined when nothing says what it costs. */ make?: MakeCost; tags: PlanTag[] };

/**
 * Every product of one type in Inventory (archived ones left out), once per
 * version sold, with what it costs to make. `averageMade` stands in for
 * products with no cost of their own.
 */
export function planRows(rows: CatalogRow[], type: ProductType, tagNames: Map<string, string>, pins: PinCostRow[], averageMade: number | undefined, soldOn: Map<string, Set<string>> = new Map()): PlanRow[] {
  const ofType = rows.filter((r) => r.product.status !== "archived" && productTypeOf(r.product, tagNames) === type);
  const pinOf = new Map(pins.filter((p) => p.productId).map((p) => [p.productId!, p]));
  return ofType.map(({ product, variant }) => {
    const pin = pinOf.get(product.id);
    const make: MakeCost | undefined = pin ? { made: pin.perPin, setup: pin.ordered > 0 ? pin.setup / pin.ordered : 0, from: "pinOrder" }
      : variant.cost ? { made: variant.cost, setup: 0, from: "inventory" }
      : averageMade ? { made: averageMade, setup: 0, from: "average" } : undefined;
    const versions = ofType.filter((r) => r.product.id === product.id).length;
    return { key: variant.id, productId: product.id, variantId: variant.id, price: variant.price, make, tags: planTags({ product, variant }, tagNames, soldOn), name: versions > 1 ? `${product.name} · ${variant.name || variant.sku}` : product.name };
  });
}

/** What one board or sticker cost to make on average: everything spent on them over all those sold or still in stock. */
export function averageMade(type: ProductType, byCategory: Record<string, number>, sold: number, onHand: number): number | undefined {
  // Pins are costed from their own pin orders.
  const spent = type === "boards" ? byCategory["pin-boards"] : type === "stickers" ? byCategory.stickers : undefined;
  const made = sold + Math.max(0, onHand);
  return spent && made > 0 ? spent / made : undefined;
}

export type PlanTag = { name: string; /** Set when it's a sales platform. */ channel?: Order["channel"] };
const CHANNEL_NAME: Partial<Record<string, string>> = { square: "Square", etsy: "Etsy", website: "Website", market: "Market", wholesale: "Wholesale" };

/** A name's telling words: no case, punctuation or accents, and none of the words any pin, board or sticker could have. */
function tellingWords(name: string): Set<string> {
  const words = name.normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return new Set(words.map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w))
    .filter((w) => !["a", "an", "the", "of", "for", "and", "enamel", "pin", "board", "pinboard", "sticker", "lapel", "vinyl"].includes(w)));
}
const within = (a: Set<string>, b: Set<string>) => [...a].every((w) => b.has(w));

/**
 * The Inventory variants a sold item's title is about, for items that came
 * with no product code to match (Etsy titles are long: "Corgi Enamel Pin, Dog
 * Lover Gift"). A product matches when all its telling words are in the title;
 * "Aussie" gives way to "Mini Aussie" when both do. A short title matches a
 * longer product name only when just one product fits.
 */
export function variantsNamed(title: string, rows: Pick<CatalogRow, "product" | "variant">[], typeOfVariant: Map<string, ProductType | undefined>): string[] {
  const words = tellingWords(title);
  if (words.size === 0) return [];
  const type = typeFromWords([title]);
  const products = rows.map((r) => ({ id: r.product.id, variantId: r.variant.id, words: tellingWords(r.product.name) }))
    .filter((p) => p.words.size > 0 && (!type || (typeOfVariant.get(p.variantId) ?? type) === type));
  const full = products.filter((p) => within(p.words, words));
  if (full.length > 0) return full.filter((p) => !full.some((q) => q.words.size > p.words.size && within(p.words, q.words))).map((p) => p.variantId);
  const partial = products.filter((p) => within(words, p.words));
  return new Set(partial.map((p) => p.id)).size === 1 ? partial.map((p) => p.variantId) : [];
}

/** The platforms each variant has been sold on, from the orders. Items not linked to Inventory go by their title. */
export function channelsSoldOn(
  orders: Pick<Order, "status" | "channel" | "items" | "deletedAt">[], rows: Pick<CatalogRow, "product" | "variant">[], typeOfVariant: Map<string, ProductType | undefined>,
): Map<string, Set<Order["channel"]>> {
  const out = new Map<string, Set<Order["channel"]>>();
  const known = new Set(rows.map((r) => r.variant.id));
  const byTitle = new Map<string, string[]>();
  for (const o of orders) {
    if (o.deletedAt || !isSale(o.status)) continue;
    for (const i of o.items ?? []) {
      let ids = i.variantId && known.has(i.variantId) ? [i.variantId] : byTitle.get(i.name);
      if (!ids) byTitle.set(i.name, ids = variantsNamed(i.name, rows, typeOfVariant));
      for (const id of ids) out.set(id, (out.get(id) ?? new Set()).add(o.channel));
    }
  }
  return out;
}

/** The platforms the shop has sold on at all, so each has its tag to filter by even before a product matches. */
export function shopPlatforms(orders: Pick<Order, "status" | "channel" | "deletedAt">[]): PlanTag[] {
  const used = new Set(orders.filter((o) => !o.deletedAt && isSale(o.status)).map((o) => o.channel as string));
  return Object.keys(CHANNEL_NAME).filter((c) => used.has(c)).map((c) => ({ name: CHANNEL_NAME[c]!, channel: c as Order["channel"] }));
}

/**
 * The tags a product shows on Planning: the platforms it is synced from or has
 * sold on, then its inventory tags. The ones that only say "pin" or "sticker"
 * are left out, since the list is already of one type, and a tag named after a
 * platform is that platform.
 */
export function planTags({ product, variant }: Pick<CatalogRow, "product" | "variant">, tagNames: Map<string, string>, soldOn: Map<string, Set<string>>): PlanTag[] {
  const channels = new Set([product.source, variant.source, ...Object.keys(variant.externalIds ?? {}), ...(soldOn.get(variant.id) ?? [])]);
  const own: string[] = [];
  for (const id of tagIdsOf(product)) {
    const name = tagNames.get(id);
    if (!name) continue;
    const channel = Object.keys(CHANNEL_NAME).find((c) => c === name.trim().toLowerCase());
    if (channel) channels.add(channel as Order["channel"]);
    else if (!typeFromWords([name])) own.push(name);
  }
  return [
    ...Object.keys(CHANNEL_NAME).filter((c) => channels.has(c as Order["channel"])).map((c) => ({ name: CHANNEL_NAME[c]!, channel: c as Order["channel"] })),
    ...own.sort((a, b) => a.localeCompare(b)).map((name) => ({ name })),
  ];
}

/** Share of sales the platforms kept, 0 to 1: across every sale, or one platform's. Undefined with no sales to go by. */
export function feeRate(orders: Pick<Order, "status" | "channel" | "total" | "fees" | "mergedInto" | "deletedAt">[], channel?: string): number | undefined {
  const sales = orders.filter((o) => isCounted(o) && (!channel || o.channel === channel));
  const total = sales.reduce((n, o) => n + o.total, 0);
  return total > 0 ? Math.min(sales.reduce((n, o) => n + (o.fees ?? 0), 0) / total, 0.99) : undefined;
}
