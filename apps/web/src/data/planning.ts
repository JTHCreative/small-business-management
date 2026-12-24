import { isSale, type Order } from "@sbm/schema";
import type { WithId } from "./common";
import type { PinCostRow } from "./expenses";
import type { CatalogRow } from "./inventory";

/**
 * Expense categories that are not shared across everything sold: the first four
 * are already counted pin by pin (its pin orders, and packing and postage), and
 * the last two are what other products cost to make.
 */
const COUNTED_ELSEWHERE = new Set(["pin-production", "packaging", "backing-cards", "postage", "stickers", "pin-boards"]);

/** The period's running costs (ads, subscriptions, tools, the business's own categories…), largest first. */
export function runningCosts(byCategory: Record<string, number>): { id: string; amount: number }[] {
  return Object.entries(byCategory).filter(([id, amount]) => amount > 0 && !COUNTED_ELSEWHERE.has(id))
    .map(([id, amount]) => ({ id, amount })).sort((a, b) => b.amount - a.amount);
}

/** Items on orders that count as sales. A merged copy is the same sale as another order, so it is left out. */
export function itemsSold(orders: Pick<Order, "status" | "itemCount" | "mergedInto" | "deletedAt">[]): number {
  return orders.filter((o) => isSale(o.status) && !o.mergedInto && !o.deletedAt).reduce((n, o) => n + (o.itemCount ?? 1), 0);
}

export type PlanAssumptions = {
  /** Packing and posting one pin sold. */
  packing: number;
  /** Running costs to cover, and the number of items they are shared across. */
  running: number;
  items: number;
  /** Share of a sale the platforms keep, 0 to 1. */
  feeRate: number;
  /** Share of the price to keep as profit, 0 to 1. */
  margin: number;
};

export type PinPlan = {
  /** The full cost of one pin sold, in minor units, unrounded, and the parts of it. */
  made: number; setup: number; packing: number; running: number; cost: number;
  /** The price that covers the cost and the platform's fee with nothing left over. Undefined when fees take everything. */
  breakEven?: number;
  /** The price that also leaves the target margin, rounded up to the next 50 cents. Undefined when no price can. */
  suggested?: number;
  /** At today's price, after fees. */
  profit?: number;
  margin?: number;
};

export function planPin(pin: Pick<PinCostRow, "perPin" | "setup" | "ordered">, price: number | undefined, a: PlanAssumptions): PinPlan {
  const made = pin.perPin;
  const setup = pin.ordered > 0 ? pin.setup / pin.ordered : 0;
  const running = a.items > 0 ? a.running / a.items : 0;
  const cost = made + setup + a.packing + running;
  const keeps = 1 - a.feeRate;
  const profit = price === undefined ? undefined : price * keeps - cost;
  return {
    made, setup, packing: a.packing, running, cost,
    breakEven: keeps > 0 ? Math.ceil(cost / keeps) : undefined,
    suggested: keeps - a.margin > 0 ? Math.ceil(cost / (keeps - a.margin) / 50) * 50 : undefined,
    profit,
    margin: price ? profit! / price : undefined,
  };
}

export type PlanRow = { key: string; name: string; productId?: string; price?: number; pin: PinCostRow };

/** Each pin with a pin order, once per version sold (each has its own price). Pins not in Inventory have no price. */
export function planRows(pins: PinCostRow[], catalog: Pick<CatalogRow, "product" | "variant">[]): PlanRow[] {
  return pins.flatMap((pin): PlanRow[] => {
    const versions = pin.productId ? catalog.filter((r) => r.product.id === pin.productId) : [];
    if (versions.length === 0) return [{ key: pin.productId ?? `name:${pin.name}`, name: pin.name, pin }];
    return versions.map(({ product, variant }: { product: WithId<CatalogRow["product"]>; variant: WithId<CatalogRow["variant"]> }) => ({
      key: variant.id, productId: product.id, price: variant.price, pin,
      name: versions.length > 1 ? `${product.name} · ${variant.name || variant.sku}` : product.name,
    }));
  });
}

/** A typed percentage ("60", "6.5%") as a share from 0 up to (not including) 1, or null. */
export function parsePercent(input: string): number | null {
  const t = input.trim().replace(/\s*%$/, "");
  if (!/^\d{1,2}(\.\d+)?$/.test(t)) return null;
  return Number(t) / 100;
}
