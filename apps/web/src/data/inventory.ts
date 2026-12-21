import { useMemo } from "react";
import { deleteField, getDoc, getDocs, orderBy, query, runTransaction, where, writeBatch, limit } from "firebase/firestore";
import { stockLevelId, type GroupIcon, type Location, type Product, type ProductGroup, type StockLevel, type StockMovement, type Variant } from "@sbm/schema";
import { db } from "../lib/firebase";
import type { Async } from "../lib/useAsync";
import { col, compact, newId, onCreate, onUpdate, ref, type WithId } from "./common";
import { useLiveQuery } from "./useLive";

export type StockState = "ok" | "low" | "out";
export type CatalogRow = {
  variant: WithId<Variant>;
  product: WithId<Product>;
  /** Units on hand across every location. */
  onHand: number;
  levels: WithId<StockLevel>[];
  state: StockState;
};
export type Catalog = { rows: CatalogRow[]; products: WithId<Product>[]; locations: WithId<Location>[] };

/** Low when at or below its reorder point at any location that tracks one; out when nothing is left anywhere. */
export function stockState(levels: Pick<StockLevel, "quantity" | "reorderPoint">[]): StockState {
  const onHand = levels.reduce((n, l) => n + l.quantity, 0);
  if (onHand <= 0) return "out";
  return levels.some((l) => l.reorderPoint !== undefined && l.reorderPoint > 0 && l.quantity <= l.reorderPoint) ? "low" : "ok";
}

export function buildCatalog(
  products: WithId<Product>[], variants: WithId<Variant>[], levels: WithId<StockLevel>[], locations: WithId<Location>[],
): Catalog {
  const live = <T extends { deletedAt?: unknown }>(xs: T[]) => xs.filter((x) => !x.deletedAt);
  const byProduct = new Map(live(products).map((p) => [p.id, p]));
  const levelsByVariant = new Map<string, WithId<StockLevel>[]>();
  for (const l of live(levels)) levelsByVariant.set(l.variantId, [...(levelsByVariant.get(l.variantId) ?? []), l]);
  const rows: CatalogRow[] = [];
  for (const variant of live(variants)) {
    const product = byProduct.get(variant.productId);
    if (!product) continue;
    const own = levelsByVariant.get(variant.id) ?? [];
    rows.push({ variant, product, levels: own, onHand: own.reduce((n, l) => n + l.quantity, 0), state: stockState(own) });
  }
  rows.sort((a, b) => a.product.name.localeCompare(b.product.name) || a.variant.sku.localeCompare(b.variant.sku));
  return {
    rows,
    products: [...byProduct.values()].sort((a, b) => a.name.localeCompare(b.name)),
    locations: live(locations).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** Everything the inventory screens need, live, in four queries. */
export function useCatalog(businessId: string): Async<Catalog> {
  const products = useLiveQuery<Product>(() => col(businessId, "products"), [businessId]);
  const variants = useLiveQuery<Variant>(() => col(businessId, "variants"), [businessId]);
  const levels = useLiveQuery<StockLevel>(() => col(businessId, "stockLevels"), [businessId]);
  const locations = useLiveQuery<Location>(() => col(businessId, "locations"), [businessId]);
  return useMemo(() => {
    const all = [products, variants, levels, locations];
    const failed = all.find((s) => s.status === "error");
    if (failed?.status === "error") return failed;
    if (products.status !== "ready" || variants.status !== "ready" || levels.status !== "ready" || locations.status !== "ready") {
      return { status: "loading" } as const;
    }
    return { status: "ready", data: buildCatalog(products.data, variants.data, levels.data, locations.data) } as const;
  }, [products, variants, levels, locations]);
}

export function useStockHistory(businessId: string, variantId: string) {
  return useLiveQuery<StockMovement>(
    () => query(col(businessId, "stockMovements"), where("variantId", "==", variantId), orderBy("createdAt", "desc"), limit(20)),
    [businessId, variantId],
  );
}

export type ProductInput = { name: string; category?: string; description?: string; status: Product["status"]; groupId?: string };
export type VariantInput = { sku: string; name?: string; price: number; cost?: number };

export async function createProduct(
  businessId: string, uid: string, currency: string,
  input: ProductInput & { variant: VariantInput; opening?: { locationId: string; quantity: number; reorderPoint?: number } },
): Promise<string> {
  const productId = newId(businessId, "products");
  const variantId = newId(businessId, "variants");
  const batch = writeBatch(db);
  const { variant, opening, ...product } = input;
  batch.set(ref(businessId, "products", productId), { ...compact(product), ...onCreate(uid) });
  batch.set(ref(businessId, "variants", variantId), { productId, ...compact(variant), currency, ...onCreate(uid) });
  if (opening) {
    batch.set(ref(businessId, "stockLevels", stockLevelId(variantId, opening.locationId)), {
      variantId, productId, locationId: opening.locationId, quantity: opening.quantity,
      ...compact({ reorderPoint: opening.reorderPoint }), ...onCreate(uid),
    });
    if (opening.quantity !== 0) {
      batch.set(ref(businessId, "stockMovements", newId(businessId, "stockMovements")), {
        variantId, locationId: opening.locationId, delta: opening.quantity, reason: "restock", note: "Opening count", ...onCreate(uid),
      });
    }
  }
  await batch.commit();
  return productId;
}

export async function updateProduct(businessId: string, uid: string, productId: string, input: ProductInput) {
  // merge so that fields this form does not show (images, sync fields) are kept
  const batch = writeBatch(db);
  batch.set(ref(businessId, "products", productId),
    { name: input.name, status: input.status, category: input.category ?? "", description: input.description ?? "", ...(input.groupId !== undefined ? { groupId: input.groupId || deleteField() } : {}), ...onUpdate(uid) },
    { merge: true });
  await batch.commit();
}

export async function saveVariant(
  businessId: string, uid: string, currency: string, productId: string, variantId: string | null, input: VariantInput,
) {
  const batch = writeBatch(db);
  if (variantId) {
    batch.set(ref(businessId, "variants", variantId),
      { sku: input.sku, name: input.name ?? "", price: input.price, cost: input.cost ?? 0, ...onUpdate(uid) }, { merge: true });
  } else {
    batch.set(ref(businessId, "variants", newId(businessId, "variants")), { productId, ...compact(input), currency, ...onCreate(uid) });
  }
  await batch.commit();
}

export type StockChange = {
  variantId: string; productId?: string; locationId: string; delta: number;
  reason: StockMovement["reason"]; note?: string; orderId?: string;
};

/**
 * Change stock and record why, together or not at all. Reads the current
 * count inside a transaction so two people adjusting at once cannot lose an
 * update. Returns the new quantity.
 */
export async function adjustStock(businessId: string, uid: string, change: StockChange, reorderPoint?: number): Promise<number> {
  if (!Number.isInteger(change.delta)) throw new Error("Stock changes must be whole numbers");
  return runTransaction(db, async (tx) => {
    const levelRef = ref(businessId, "stockLevels", stockLevelId(change.variantId, change.locationId));
    const snap = await tx.get(levelRef);
    const quantity = (snap.exists() ? (snap.get("quantity") as number) : 0) + change.delta;
    if (snap.exists()) {
      tx.update(levelRef, { quantity, ...compact({ reorderPoint }), ...onUpdate(uid) });
    } else {
      tx.set(levelRef, {
        variantId: change.variantId, locationId: change.locationId, quantity,
        ...compact({ productId: change.productId, reorderPoint }), ...onCreate(uid),
      });
    }
    if (change.delta !== 0) {
      tx.set(ref(businessId, "stockMovements", newId(businessId, "stockMovements")), {
        variantId: change.variantId, locationId: change.locationId, delta: change.delta, reason: change.reason,
        ...compact({ note: change.note, orderId: change.orderId }), ...onCreate(uid),
      });
    }
    return quantity;
  });
}

export async function addLocation(businessId: string, uid: string, name: string): Promise<string> {
  const id = newId(businessId, "locations");
  const batch = writeBatch(db);
  batch.set(ref(businessId, "locations", id), { name, ...onCreate(uid) });
  await batch.commit();
  return id;
}

export async function productExists(businessId: string, productId: string) {
  return (await getDoc(ref(businessId, "products", productId))).exists();
}

// ------------------------------------------------------------------ groups

/** The groups, A to Z. */
export function useGroups(businessId: string): Async<WithId<ProductGroup>[]> {
  const groups = useLiveQuery<ProductGroup>(() => col(businessId, "groups"), [businessId]);
  return useMemo(() => (groups.status === "ready"
    ? { status: "ready", data: groups.data.filter((g) => !g.deletedAt).sort((a, b) => a.name.localeCompare(b.name)) } as const
    : groups), [groups]);
}

/** Products per group (archived ones left out), plus how many are in no group. */
export function groupCounts(products: Pick<Product, "status" | "groupId">[], groupIds: Iterable<string>): { byGroup: Map<string, number>; ungrouped: number } {
  const known = new Set(groupIds);
  const byGroup = new Map<string, number>([...known].map((id) => [id, 0]));
  let ungrouped = 0;
  for (const p of products) {
    if (p.status === "archived") continue;
    if (p.groupId && known.has(p.groupId)) byGroup.set(p.groupId, (byGroup.get(p.groupId) ?? 0) + 1);
    else ungrouped += 1;
  }
  return { byGroup, ungrouped };
}

export async function createGroup(businessId: string, uid: string, input: { name: string; icon: GroupIcon }): Promise<string> {
  const id = newId(businessId, "groups");
  const batch = writeBatch(db);
  batch.set(ref(businessId, "groups", id), { name: input.name, icon: input.icon, ...onCreate(uid) });
  await batch.commit();
  return id;
}

export async function updateGroup(businessId: string, uid: string, id: string, input: { name: string; icon: GroupIcon }) {
  const batch = writeBatch(db);
  batch.update(ref(businessId, "groups", id), { name: input.name, icon: input.icon, ...onUpdate(uid) });
  await batch.commit();
}

/** Delete a group. Its products stay; they just go back to being ungrouped. */
export async function deleteGroup(businessId: string, uid: string, id: string) {
  const members = await getDocs(query(col(businessId, "products"), where("groupId", "==", id)));
  for (let i = 0; i < members.docs.length; i += 400) {
    const batch = writeBatch(db);
    members.docs.slice(i, i + 400).forEach((d) => batch.update(d.ref, { groupId: deleteField(), ...onUpdate(uid) }));
    await batch.commit();
  }
  const batch = writeBatch(db);
  batch.delete(ref(businessId, "groups", id));
  await batch.commit();
}

/** File a product under a group, or pass null to take it out of its group. */
export async function setProductGroup(businessId: string, uid: string, productId: string, groupId: string | null) {
  const batch = writeBatch(db);
  batch.update(ref(businessId, "products", productId), { groupId: groupId ?? deleteField(), ...onUpdate(uid) });
  await batch.commit();
}

/** Whether none, some or all of the visible products are ticked, for the "select all" box. */
export function selectionState(visible: string[], selected: Set<string>): "none" | "some" | "all" {
  const n = new Set(visible).size === 0 ? 0 : [...new Set(visible)].filter((id) => selected.has(id)).length;
  return n === 0 ? "none" : n === new Set(visible).size ? "all" : "some";
}

/** File several products under one group (or none) in one go. Returns how many were moved. */
export async function setProductsGroup(businessId: string, uid: string, productIds: string[], groupId: string | null): Promise<number> {
  const ids = [...new Set(productIds)];
  for (let i = 0; i < ids.length; i += 400) {
    const batch = writeBatch(db);
    ids.slice(i, i + 400).forEach((id) => batch.update(ref(businessId, "products", id), { groupId: groupId ?? deleteField(), ...onUpdate(uid) }));
    await batch.commit();
  }
  return ids.length;
}

/** What one bulk change does to every ticked product. Price and cost go on each of the product's variants. */
export type ProductBulkChange =
  | { field: "group"; groupId: string | null }
  | { field: "status"; status: Product["status"] }
  | { field: "category"; category: string }
  | { field: "price"; price: number }
  | { field: "cost"; cost: number | null };

/** Fields a sync rewrites from its platform: changing them here on a synced product would be undone. */
const PLATFORM_FIELDS: ProductBulkChange["field"][] = ["status", "category", "price"];
const isSyncedRecord = (r: { source?: string }) => Boolean(r.source && r.source !== "manual");

/**
 * Apply one change to many products in batches. Products from Square or Etsy
 * are skipped for the fields their platform owns. Returns how many were
 * changed and how many skipped for that reason.
 */
export async function bulkEditProducts(
  businessId: string, uid: string, catalog: Catalog, productIds: string[], change: ProductBulkChange,
): Promise<{ changed: number; skipped: number }> {
  const wanted = new Set(productIds);
  const products = catalog.products.filter((p) => wanted.has(p.id));
  const owned = PLATFORM_FIELDS.includes(change.field);
  const target = owned ? products.filter((p) => !isSyncedRecord(p)) : products;
  const ids = new Set(target.map((p) => p.id));
  const writes: { path: string[]; data: Record<string, unknown> }[] = [];
  if (change.field === "price" || change.field === "cost") {
    const variants = new Map(catalog.rows.filter((r) => ids.has(r.product.id)).map((r) => [r.variant.id, r.variant]));
    for (const v of variants.values()) {
      if (change.field === "price" && isSyncedRecord(v)) continue;
      writes.push({ path: ["variants", v.id], data: change.field === "price" ? { price: change.price } : { cost: change.cost ?? deleteField() } });
    }
  } else {
    const data = change.field === "group" ? { groupId: change.groupId ?? deleteField() }
      : change.field === "status" ? { status: change.status }
      : { category: change.category.trim() || deleteField() };
    for (const p of target) writes.push({ path: ["products", p.id], data });
  }
  for (let i = 0; i < writes.length; i += 400) {
    const batch = writeBatch(db);
    writes.slice(i, i + 400).forEach((w) => batch.update(ref(businessId, ...w.path), { ...w.data, ...onUpdate(uid) }));
    await batch.commit();
  }
  return { changed: target.length, skipped: products.length - target.length };
}
