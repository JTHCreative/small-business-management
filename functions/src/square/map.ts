/**
 * Square → app translation. Pure functions only: no network, no database, so
 * every rule here is covered by plain unit tests.
 *
 * Document ids are `square_<Square id>` (see syncedDocId), so a repeat sync
 * overwrites what it wrote before instead of adding a copy.
 */
import { summarizeItems, type OrderStatus } from "@sbm/schema";

// ------------------------------------------------------------------ Square shapes
// Only the fields this app reads. Square sends many more.

export type SqMoney = { amount?: number | null; currency?: string | null };

export type SqLocation = { id: string; name?: string; status?: string; currency?: string };

export type SqCatalogObject = {
  id: string;
  type: string;
  is_deleted?: boolean;
  present_at_all_locations?: boolean;
  item_data?: {
    name?: string;
    description?: string;
    description_plaintext?: string;
    is_archived?: boolean;
    category_id?: string;
    categories?: { id: string }[];
    variations?: SqCatalogObject[];
  };
  item_variation_data?: {
    item_id?: string;
    name?: string;
    sku?: string;
    price_money?: SqMoney;
  };
  category_data?: { name?: string };
};

export type SqInventoryCount = {
  catalog_object_id: string;
  catalog_object_type?: string;
  state?: string;
  location_id: string;
  quantity?: string;
};

export type SqLineItem = {
  uid?: string;
  name?: string;
  variation_name?: string;
  quantity?: string;
  catalog_object_id?: string;
  base_price_money?: SqMoney;
  total_discount_money?: SqMoney;
};

export type SqOrder = {
  id: string;
  location_id?: string;
  state?: string; // OPEN, COMPLETED, CANCELED, DRAFT
  created_at?: string;
  updated_at?: string;
  closed_at?: string;
  customer_id?: string;
  line_items?: SqLineItem[];
  tenders?: { id?: string; type?: string; amount_money?: SqMoney; processing_fee_money?: SqMoney }[];
  /** On a separate "return" order Square creates for a refund; source_order_id is the original sale. */
  returns?: { source_order_id?: string }[];
  total_money?: SqMoney;
  total_tax_money?: SqMoney;
  total_discount_money?: SqMoney;
  net_amounts?: { total_money?: SqMoney; tax_money?: SqMoney; discount_money?: SqMoney; service_charge_money?: SqMoney };
  /** Shipping and other charges (e.g. "ground shipping") on website orders. */
  total_service_charge_money?: SqMoney;
  return_amounts?: { total_money?: SqMoney };
};

/** A payment towards an order. Square keeps fees and refunded amounts here, not on the order. */
export type SqPayment = {
  id: string;
  order_id?: string;
  /** Square often attaches the buyer here rather than to the order. */
  customer_id?: string;
  status?: string; // APPROVED, PENDING, COMPLETED, CANCELED, FAILED
  amount_money?: SqMoney;
  refunded_money?: SqMoney;
  processing_fee?: { amount_money?: SqMoney }[];
};

export type SqCustomer = {
  id: string;
  given_name?: string;
  family_name?: string;
  company_name?: string;
  nickname?: string;
  email_address?: string;
  phone_number?: string;
};

// ------------------------------------------------------------------ app shapes (without audit fields)

export const sqId = (squareId: string) => `square_${squareId}`;

const cents = (m: SqMoney | undefined | null): number => {
  const n = m?.amount;
  return typeof n === "number" && Number.isFinite(n) ? Math.round(n) : 0;
};

const text = (s: string | undefined | null, max: number): string | undefined => {
  const t = (s ?? "").trim();
  return t ? t.slice(0, max) : undefined;
};

/** Drops undefined values, which Firestore refuses. */
function clean<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

export function mapLocation(l: SqLocation) {
  return { id: sqId(l.id), data: clean({ name: text(l.name, 200) ?? "Square location", source: "square", externalId: l.id }) };
}

export type MappedCatalog = {
  products: { id: string; data: Record<string, unknown> }[];
  variants: { id: string; data: Record<string, unknown> }[];
};

/**
 * Items become products and their variations become variants. A variation
 * without a SKU gets a readable stand-in, because the app needs one.
 */
export function mapCatalog(objects: SqCatalogObject[], fallbackCurrency: string): MappedCatalog {
  const categories = new Map<string, string>();
  for (const o of objects) if (o.type === "CATEGORY" && o.category_data?.name) categories.set(o.id, o.category_data.name);

  const products: MappedCatalog["products"] = [];
  const variants: MappedCatalog["variants"] = [];
  for (const o of objects) {
    if (o.type !== "ITEM" || !o.item_data) continue;
    const item = o.item_data;
    const categoryId = item.categories?.[0]?.id ?? item.category_id;
    const name = text(item.name, 200) ?? "Untitled Square item";
    products.push({
      id: sqId(o.id),
      data: clean({
        name,
        status: o.is_deleted || item.is_archived ? "archived" : "active",
        description: text(item.description_plaintext ?? item.description, 5000),
        category: categoryId ? text(categories.get(categoryId), 100) : undefined,
        source: "square",
        externalId: o.id,
      }),
    });
    for (const v of item.variations ?? []) {
      const vd = v.item_variation_data ?? {};
      variants.push({
        id: sqId(v.id),
        data: clean({
          productId: sqId(o.id),
          sku: text(vd.sku, 100) ?? `SQ-${v.id.slice(-8)}`,
          name: text(vd.name, 200),
          price: Math.max(0, cents(vd.price_money)), // variable-price items have none
          currency: vd.price_money?.currency ?? fallbackCurrency,
          externalIds: { square: v.id },
          source: "square",
          externalId: v.id,
        }),
      });
    }
  }
  return { products, variants };
}

/** Square counts can be fractional (sold by weight); the app counts whole items. */
export function mapCount(c: SqInventoryCount, productIdByVariation: Map<string, string>) {
  const variantId = sqId(c.catalog_object_id);
  const locationId = sqId(c.location_id);
  const q = Number(c.quantity ?? "0");
  return {
    id: `${variantId}_${locationId}`,
    data: clean({
      variantId,
      locationId,
      productId: productIdByVariation.get(c.catalog_object_id),
      quantity: Number.isFinite(q) ? Math.floor(q) : 0,
      source: "square",
      externalId: `${c.catalog_object_id}@${c.location_id}`,
    }),
  };
}

/**
 * Square makes a blank profile for every new card it sees ("instant
 * profiles"). Only profiles with a name become clients here.
 */
export function hasName(c: SqCustomer | undefined): c is SqCustomer {
  return Boolean(c && [c.given_name, c.family_name, c.company_name, c.nickname].some((s) => s?.trim()));
}

/** The order's buyer: on the order itself, or else on one of its payments. */
export function buyerId(o: SqOrder, payments: SqPayment[] = []): string | undefined {
  return o.customer_id ?? payments.find((p) => p.customer_id)?.customer_id;
}

export function customerName(c: SqCustomer | undefined): string | undefined {
  if (!c) return undefined;
  const person = [c.given_name, c.family_name].map((s) => s?.trim()).filter(Boolean).join(" ");
  return text(person || c.company_name || c.nickname || c.email_address, 200);
}

export function mapCustomer(c: SqCustomer) {
  return {
    id: sqId(c.id),
    data: clean({
      name: customerName(c) ?? "Square customer",
      email: text(c.email_address, 320),
      phone: text(c.phone_number, 50),
      source: "square",
      externalId: c.id,
    }),
  };
}

/**
 * Square records a refund as a separate order with no items of its own, whose
 * `returns` point at the original sale. Such an order is not a sale.
 */
export function isReturnOnly(o: SqOrder): boolean {
  return (o.line_items?.length ?? 0) === 0 && (o.returns?.length ?? 0) > 0;
}

/** The original sales a return-only order refers to. */
export const returnSources = (o: SqOrder): string[] =>
  (o.returns ?? []).map((r) => r.source_order_id).filter((id): id is string => Boolean(id));

/**
 * What the app should call this order. Money only counts paid, shipped and
 * completed orders, so getting this right decides what reaches the books.
 */
export function orderStatus(o: SqOrder, netTotal: number, refunded = 0): OrderStatus | null {
  const state = (o.state ?? "").toUpperCase();
  if (state === "DRAFT") return null; // not a sale yet: skip entirely
  if (state === "CANCELED") return "cancelled";
  const returned = refunded > 0 || (o.returns?.length ?? 0) > 0 || cents(o.return_amounts?.total_money) > 0;
  if (returned && netTotal <= 0) return "refunded";
  if (state === "COMPLETED") return "completed";
  const paid = (o.tenders ?? []).some((t) => cents(t.amount_money) > 0);
  return paid ? "paid" : "open";
}

const LIVE_PAYMENT = new Set(["COMPLETED", "APPROVED", "PENDING"]);

export type MappedOrder = {
  id: string;
  data: Record<string, unknown>;
  lines: { id: string; data: Record<string, unknown> }[];
};

/**
 * Null for orders the app should not show (drafts, refund records, or nothing
 * in them). `payments` are this order's payments, when known: they carry the
 * card fees and refunded amounts.
 */
export function mapOrder(o: SqOrder, customers: Map<string, SqCustomer>, fallbackCurrency: string, payments: SqPayment[] = []): MappedOrder | null {
  if (isReturnOnly(o)) return null;
  const gross = cents(o.total_money);
  const live = payments.filter((p) => LIVE_PAYMENT.has((p.status ?? "COMPLETED").toUpperCase()));
  const refunded = live.reduce((sum, p) => sum + Math.max(0, cents(p.refunded_money)), 0);
  // Without payment details, fall back to what the order itself says.
  const total = payments.length ? gross - refunded : o.net_amounts?.total_money ? cents(o.net_amounts.total_money) : gross;
  const status = orderStatus(o, total, refunded);
  if (!status) return null;
  const lines = (o.line_items ?? []).map((li, i) => {
    const q = Math.max(1, Math.round(Number(li.quantity ?? "1")) || 1);
    const name = [li.name, li.variation_name && li.variation_name !== "Regular" ? li.variation_name : undefined].filter(Boolean).join(" – ");
    return {
      id: sqId(li.uid ?? `${o.id}-${i}`),
      data: clean({
        name: text(name, 300) ?? "Square item",
        variantId: li.catalog_object_id ? sqId(li.catalog_object_id) : undefined,
        quantity: q,
        unitPrice: cents(li.base_price_money),
        discount: cents(li.total_discount_money) || undefined,
        source: "square",
        externalId: li.uid,
      }),
    };
  });
  if (!lines.length && total === 0) return null;
  const fees = payments.length
    ? live.reduce((sum, p) => sum + (p.processing_fee ?? []).reduce((f, x) => f + cents(x.amount_money), 0), 0)
    : (o.tenders ?? []).reduce((sum, t) => sum + Math.max(0, cents(t.processing_fee_money)), 0);
  const placed = o.created_at ?? o.closed_at ?? o.updated_at;
  const buyer = buyerId(o, payments);
  const customer = buyer ? customers.get(buyer) : undefined;
  const named = hasName(customer);
  return {
    id: sqId(o.id),
    data: clean({
      channel: "square",
      status,
      currency: o.total_money?.currency ?? fallbackCurrency,
      tax: cents(o.net_amounts?.tax_money ?? o.total_tax_money) || undefined,
      shipping: cents(o.net_amounts?.service_charge_money ?? o.total_service_charge_money) || undefined,
      discount: cents(o.net_amounts?.discount_money ?? o.total_discount_money) || undefined,
      fees: Math.max(0, fees),
      total: Math.max(0, total),
      placedAt: placed ? new Date(placed) : new Date(),
      customerId: named ? sqId(customer.id) : undefined,
      customerName: named ? customerName(customer) : undefined,
      ...summarizeItems(lines.map((l) => l.data as { name: string; quantity: number; variantId?: string })),
      source: "square",
      externalId: o.id,
    }),
    lines,
  };
}
