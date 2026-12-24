import { useMemo } from "react";
import { deleteDoc, deleteField, runTransaction } from "firebase/firestore";
import { STARTER_PACKING, type Order, type PackingGroup, type Product, type StarterPacking } from "@sbm/schema";
import { db } from "../lib/firebase";
import type { Async } from "../lib/useAsync";
import { col, newId, onCreate, onUpdate, ref, type WithId } from "./common";
import { tagIdsOf } from "./inventory";
import { isCounted, itemsSold, typeFromWords } from "./planning";
import { useLiveQuery } from "./useLive";

export type Packing = Pick<PackingGroup, "name" | "amount" | "tagIds"> & { id: string; starter?: StarterPacking };

/** The starter groups before anyone changes them: pins average the expenses, boards have it in their price, stickers go in an envelope. */
const STARTERS: Record<StarterPacking, Packing> = {
  pins: { id: "pins", starter: "pins", name: "Pins", tagIds: [] },
  boards: { id: "boards", starter: "boards", name: "Pin boards", amount: 0, tagIds: [] },
  stickers: { id: "stickers", starter: "stickers", name: "Stickers", amount: 100, tagIds: [] },
};

/** The three starter groups, as saved or as they start, then the business's own, A to Z. */
export function packingGroups(saved: WithId<PackingGroup>[]): Packing[] {
  const live = saved.filter((g) => !g.deletedAt);
  const isStarter = (id: string): id is StarterPacking => (STARTER_PACKING as readonly string[]).includes(id);
  const starters = STARTER_PACKING.map((id): Packing => {
    const g = live.find((x) => x.id === id);
    return g ? { id, starter: id, name: g.name, amount: g.amount, tagIds: [] } : STARTERS[id];
  });
  const own = live.filter((g) => !isStarter(g.id)).map(({ id, name, amount, tagIds }): Packing => ({ id, name, amount, tagIds }));
  return [...starters, ...own.sort((a, b) => a.name.localeCompare(b.name))];
}

export function usePackingGroups(businessId: string): Async<Packing[]> {
  const state = useLiveQuery<PackingGroup>(() => col(businessId, "packingGroups"), [businessId]);
  return useMemo(() => (state.status === "ready" ? { status: "ready", data: packingGroups(state.data) } as const : state), [state]);
}

/**
 * The group a product is in: one of the business's own that has one of its
 * tags, else the starter for its kind. In more than one, the dearest set
 * amount counts, so a price is never worked out too low. A cost typed for the
 * product itself (on the Expenses tab) stands in for its group's.
 */
export function packingGroupOf(product: Pick<Product, "tagIds" | "groupId" | "packingCost">, type: StarterPacking | undefined, groups: Packing[]): Packing | undefined {
  const tags = tagIdsOf(product);
  const own = groups.filter((g) => !g.starter && g.tagIds.some((t) => tags.includes(t)));
  const group = own.sort((a, b) => (b.amount ?? -1) - (a.amount ?? -1))[0] ?? groups.find((g) => g.starter && g.starter === type);
  return product.packingCost === undefined ? group : { ...(group ?? { id: "own", name: "", tagIds: [] }), amount: product.packingCost };
}

/**
 * The average packing and postage for groups with no set amount: everything
 * spent on packaging, backing cards and postage, less what the items in groups
 * with a set amount used, over the rest of the items sold. Undefined until one
 * of those sells.
 */
export function averagePacking(
  byCategory: Record<string, number>, orders: Pick<Order, "status" | "itemCount" | "items" | "mergedInto" | "deletedAt">[],
  groupOfVariant: Map<string, Packing | undefined>, groups: Packing[],
): number | undefined {
  let setItems = 0;
  let setSpend = 0;
  for (const o of orders) {
    if (!isCounted(o)) continue;
    for (const i of o.items ?? []) {
      const group = i.variantId && groupOfVariant.has(i.variantId) ? groupOfVariant.get(i.variantId) : groups.find((g) => g.starter && g.starter === typeFromWords([i.name]));
      if (group?.amount === undefined) continue;
      setItems += i.quantity;
      setSpend += i.quantity * group.amount;
    }
  }
  const rest = itemsSold(orders) - setItems;
  const spent = (byCategory.packaging ?? 0) + (byCategory["backing-cards"] ?? 0) + (byCategory.postage ?? 0);
  return rest > 0 ? Math.max(0, spent - setSpend) / rest : undefined;
}

/** Save a group; no id makes a new one. A starter group is written the first time it is changed. */
export async function savePacking(businessId: string, uid: string, input: Pick<Packing, "name" | "amount" | "tagIds">, id = newId(businessId, "packingGroups")) {
  const at = ref(businessId, "packingGroups", id);
  await runTransaction(db, async (tx) => {
    const base = { name: input.name.trim(), tagIds: input.tagIds };
    if ((await tx.get(at)).exists()) tx.update(at, { ...base, amount: input.amount ?? deleteField(), ...onUpdate(uid) });
    else tx.set(at, { ...base, ...(input.amount === undefined ? {} : { amount: input.amount }), ...onCreate(uid) });
  });
}
export const deletePacking = (businessId: string, id: string) => deleteDoc(ref(businessId, "packingGroups", id));
