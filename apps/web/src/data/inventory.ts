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

export type ProductInput = { name: string; category?: string; description?: string; status: Product["status"]; tagIds?: string[] };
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
    { name: input.name, status: input.status, category: input.category ?? "", description: input.description ?? "", ...(input.tagIds !== undefined ? { tagIds: input.tagIds, groupId: deleteField() } : {}), ...onUpdate(uid) },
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

const isCountSynced = (l: { source?: string }) => Boolean(l.source && l.source !== "manual");

/**
 * The places something is kept, main one first: the place chosen by hand, then
 * any other place holding hand-counted stock. With none chosen, the places its
 * stock is counted at. Square's own counts don't add a place once one is
 * chosen: Square only knows its own locations.
 */
export function placesOf(row: Pick<CatalogRow, "levels"> & { variant: Pick<Variant, "locationId"> }, known: Set<string>): string[] {
  const levels = row.levels.filter((l) => known.has(l.locationId)).sort((a, b) => b.quantity - a.quantity);
  const chosen = row.variant.locationId && known.has(row.variant.locationId) ? row.variant.locationId : null;
  const stocked = levels.filter((l) => l.quantity > 0 && !(chosen && isCountSynced(l))).map((l) => l.locationId);
  if (chosen) return [...new Set([chosen, ...stocked])];
  return stocked.length ? stocked : levels.slice(0, 1).map((l) => l.locationId);
}

/**
 * Keep something at one place. Stock counted by hand elsewhere moves there,
 * recorded as transfers, with its low-stock warning. Counts that come from
 * Square stay put: moving them would count them twice at the next sync.
 */
export async function setStockPlace(businessId: string, uid: string, row: CatalogRow, locationId: string): Promise<void> {
  const variantId = row.variant.id;
  const others = row.levels.filter((l) => l.locationId !== locationId && !isCountSynced(l));
  await runTransaction(db, async (tx) => {
    const targetRef = ref(businessId, "stockLevels", stockLevelId(variantId, locationId));
    const [target, ...sources] = await Promise.all([targetRef, ...others.map((l) => ref(businessId, "stockLevels", l.id))].map((r) => tx.get(r)));
    // Square owns the count at the chosen place: only note the place.
    const move = !(target.exists() && isCountSynced(target.data() as StockLevel));
    if (move) {
      const from = sources.filter((s) => s.exists()).map((s) => ({ at: s.ref, ...(s.data() as StockLevel) }))
        .filter((s) => s.quantity !== 0 || (s.reorderPoint ?? 0) > 0);
      const moved = from.reduce((n, s) => n + s.quantity, 0);
      const now = target.exists() ? (target.data() as StockLevel) : null;
      const reorderPoint = now?.reorderPoint || Math.max(0, ...from.map((s) => s.reorderPoint ?? 0)) || undefined;
      const movement = (place: string, delta: number) => {
        if (delta !== 0) tx.set(ref(businessId, "stockMovements", newId(businessId, "stockMovements")), { variantId, locationId: place, delta, reason: "transfer", ...onCreate(uid) });
      };
      for (const s of from) {
        tx.update(s.at, { quantity: 0, ...(s.reorderPoint ? { reorderPoint: 0 } : {}), ...onUpdate(uid) });
        movement(s.locationId, -s.quantity);
      }
      if (from.length) {
        if (now) tx.update(targetRef, { quantity: now.quantity + moved, ...compact({ reorderPoint }), ...onUpdate(uid) });
        else tx.set(targetRef, { variantId, productId: row.product.id, locationId, quantity: moved, ...compact({ reorderPoint }), ...onCreate(uid) });
        movement(locationId, moved);
      }
    }
    tx.update(ref(businessId, "variants", variantId), { locationId, ...onUpdate(uid) });
  });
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

/** The tags a product wears: its list, or the one group it was filed under before tags. */
export const tagIdsOf = (p: Pick<Product, "tagIds" | "groupId">): string[] => p.tagIds ?? (p.groupId ? [p.groupId] : []);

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

/** Delete a tag. Its products stay; they just stop wearing it. */
export async function deleteGroup(businessId: string, uid: string, id: string) {
  const [wearing, legacy] = await Promise.all([
    getDocs(query(col(businessId, "products"), where("tagIds", "array-contains", id))),
    getDocs(query(col(businessId, "products"), where("groupId", "==", id))),
  ]);
  const docs = [...wearing.docs, ...legacy.docs.filter((d) => !wearing.docs.some((w) => w.id === d.id))];
  for (let i = 0; i < docs.length; i += 400) {
    const batch = writeBatch(db);
    docs.slice(i, i + 400).forEach((d) => batch.update(d.ref, { tagIds: tagIdsOf(d.data() as Product).filter((t) => t !== id), groupId: deleteField(), ...onUpdate(uid) }));
    await batch.commit();
  }
  const batch = writeBatch(db);
  batch.delete(ref(businessId, "groups", id));
  await batch.commit();
}

/** Set the tags a product wears (replacing any old single group). */
export async function setProductTags(businessId: string, uid: string, productId: string, tagIds: string[]) {
  const batch = writeBatch(db);
  batch.update(ref(businessId, "products", productId), { tagIds: [...new Set(tagIds)], groupId: deleteField(), ...onUpdate(uid) });
  await batch.commit();
}

/** Whether none, some or all of the visible products are ticked, for the "select all" box. */
export function selectionState(visible: string[], selected: Set<string>): "none" | "some" | "all" {
  const n = new Set(visible).size === 0 ? 0 : [...new Set(visible)].filter((id) => selected.has(id)).length;
  return n === 0 ? "none" : n === new Set(visible).size ? "all" : "some";
}


/** What one bulk change does to every ticked product. Price and cost go on each of the product's variants. */
export type ProductBulkChange =
  | { field: "addTag" | "removeTag"; tagId: string }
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
  } else if (change.field === "addTag" || change.field === "removeTag") {
    // Each product's own list changes, so an old single group carries over as a tag.
    for (const p of target) {
      const now = tagIdsOf(p);
      const next = change.field === "addTag" ? [...new Set([...now, change.tagId])] : now.filter((t) => t !== change.tagId);
      writes.push({ path: ["products", p.id], data: { tagIds: next, groupId: deleteField() } });
    }
  } else {
    const data = change.field === "status" ? { status: change.status } : change.field === "category" ? { category: change.category.trim() || deleteField() } : {};
    for (const p of target) writes.push({ path: ["products", p.id], data });
  }
  for (let i = 0; i < writes.length; i += 400) {
    const batch = writeBatch(db);
    writes.slice(i, i + 400).forEach((w) => batch.update(ref(businessId, ...w.path), { ...w.data, ...onUpdate(uid) }));
    await batch.commit();
  }
  return { changed: target.length, skipped: products.length - target.length };
}
