/**
 * What an order holds, kept on the order itself so lists can show and filter it
 * without opening every order's lines. Square sync, Etsy sync and hand-entered
 * orders all fill it in with `summarizeItems`.
 */

/** One distinct item on an order (lines for the same item are added together). */
export type OrderItem = { name: string; quantity: number; variantId?: string };

/** The most distinct items kept on an order's summary. The lines themselves are always complete. */
export const MAX_SUMMARY_ITEMS = 50;

/**
 * What an order's item filter matches on: the inventory variant when the item
 * is linked to one, otherwise its name (so unlinked Etsy items can still be found).
 */
export function itemKey(item: { name: string; variantId?: string }): string {
  return item.variantId ? item.variantId : `name:${item.name.trim().toLowerCase().slice(0, 200)}`;
}

export type ItemSummary = { itemCount: number; items: OrderItem[]; itemKeys: string[] };

/** Total quantity, the distinct items, and the keys the orders list filters on. */
export function summarizeItems(lines: { name: string; quantity: number; variantId?: string }[]): ItemSummary {
  const byKey = new Map<string, OrderItem>();
  let itemCount = 0;
  for (const l of lines) {
    const quantity = Math.max(0, Math.round(l.quantity) || 0);
    itemCount += quantity;
    const key = itemKey(l);
    const have = byKey.get(key);
    if (have) have.quantity += quantity;
    else byKey.set(key, { name: l.name, quantity, ...(l.variantId ? { variantId: l.variantId } : {}) });
  }
  const items = [...byKey.values()].slice(0, MAX_SUMMARY_ITEMS);
  return { itemCount, items, itemKeys: [...byKey.keys()].slice(0, MAX_SUMMARY_ITEMS) };
}
