/**
 * Etsy → app translation. Pure functions: no network, no database.
 * Document ids are `etsy_<Etsy id>`, so each order is filed once, ever.
 */
import { summarizeItems, type OrderStatus } from "@sbm/schema";

export type EtsyMoney = { amount?: number; divisor?: number; currency_code?: string };

export type EtsyTransaction = {
  transaction_id: number;
  title?: string;
  quantity?: number;
  price?: EtsyMoney;
  sku?: string;
  variations?: { formatted_name?: string; formatted_value?: string }[];
};

export type EtsyReceipt = {
  receipt_id: number;
  receipt_type?: number;
  status?: string; // "paid", "completed", "open", "payment processing", "canceled", "fully refunded", "partially refunded"
  payment_method?: string;
  buyer_user_id?: number;
  buyer_email?: string;
  name?: string;
  first_line?: string;
  zip?: string;
  is_paid?: boolean;
  is_shipped?: boolean;
  created_timestamp?: number;
  updated_timestamp?: number;
  create_timestamp?: number;
  update_timestamp?: number;
  grandtotal?: EtsyMoney;
  subtotal?: EtsyMoney;
  total_shipping_cost?: EtsyMoney;
  total_tax_cost?: EtsyMoney;
  total_vat_cost?: EtsyMoney;
  discount_amt?: EtsyMoney;
  shipments?: unknown[];
  transactions?: EtsyTransaction[];
  refunds?: { amount?: EtsyMoney }[];
  [key: string]: unknown;
};

export type EtsyPayment = { amount_fees?: EtsyMoney; adjusted_fees?: EtsyMoney };

export const etsyId = (id: number | string) => `etsy_${id}`;

/** Etsy money is amount ÷ divisor in the shop currency; the app keeps whole cents. */
export function cents(m: EtsyMoney | undefined): number {
  if (!m || typeof m.amount !== "number") return 0;
  const divisor = m.divisor && m.divisor > 0 ? m.divisor : 100;
  return Math.round((m.amount * 100) / divisor);
}

export const updatedAt = (r: EtsyReceipt) => r.updated_timestamp ?? r.update_timestamp ?? r.created_timestamp ?? r.create_timestamp ?? 0;
const createdAt = (r: EtsyReceipt) => r.created_timestamp ?? r.create_timestamp ?? updatedAt(r);

function clean<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}
const text = (s: string | undefined, max: number) => { const t = (s ?? "").trim(); return t ? t.slice(0, max) : undefined; };
const hasAddress = (r: EtsyReceipt) => Boolean(text(r.first_line, 200) || text(r.zip, 20));

// ------------------------------------------------------------------ "sold in person"

/**
 * How to recognise an Etsy order that came from Square in person. Etsy does
 * not document a marker, so the rule is set per shop after looking at real
 * orders. Every condition given must hold; an empty rule matches nothing.
 */
export type InPersonRule = { paymentMethods?: string[]; noShippingAddress?: boolean; noShipments?: boolean; receiptTypes?: number[] };

export function isInPerson(r: EtsyReceipt, rule: InPersonRule | undefined): boolean {
  if (!rule) return false;
  const checks: boolean[] = [];
  if (rule.paymentMethods?.length) checks.push(rule.paymentMethods.includes(String(r.payment_method ?? "")));
  if (rule.receiptTypes?.length) checks.push(rule.receiptTypes.includes(Number(r.receipt_type)));
  if (rule.noShippingAddress) checks.push(!hasAddress(r));
  if (rule.noShipments) checks.push(!(Array.isArray(r.shipments) && r.shipments.length > 0));
  return checks.length > 0 && checks.every(Boolean);
}

/**
 * What an order looks like, without anything personal: used by the look-first
 * run to find the in-person marker. No names, emails, addresses or item names.
 */
export function previewRow(r: EtsyReceipt) {
  return {
    created: new Date(createdAt(r) * 1000).toISOString(),
    total: cents(r.grandtotal),
    status: r.status ?? "",
    paymentMethod: r.payment_method ?? "",
    receiptType: r.receipt_type ?? null,
    isShipped: Boolean(r.is_shipped),
    hasShippingAddress: hasAddress(r),
    shipments: Array.isArray(r.shipments) ? r.shipments.length : 0,
    items: r.transactions?.length ?? 0,
  };
}

// ------------------------------------------------------------------ orders

export function receiptStatus(r: EtsyReceipt, netTotal: number, refunded: number): OrderStatus {
  const s = (r.status ?? "").toLowerCase();
  if (s === "canceled" || s === "cancelled") return "cancelled";
  if (s === "fully refunded" || (refunded > 0 && netTotal <= 0)) return "refunded";
  if (s === "completed") return "completed";
  if (s === "paid" || r.is_paid) return r.is_shipped ? "shipped" : "paid";
  return "open";
}

export type MappedOrder = { id: string; data: Record<string, unknown>; lines: { id: string; data: Record<string, unknown> }[] };

/**
 * `variantBySku` links an item to a product the app already knows (e.g. from
 * Square) when the SKUs match; otherwise the line keeps only its name.
 */
export function mapReceipt(r: EtsyReceipt, fallbackCurrency: string, payments: EtsyPayment[] = [], variantBySku = new Map<string, string>()): MappedOrder {
  const gross = cents(r.grandtotal);
  const refunded = (r.refunds ?? []).reduce((sum, x) => sum + Math.max(0, cents(x.amount)), 0);
  const total = Math.max(0, gross - refunded);
  const status = receiptStatus(r, total, refunded);
  const fees = payments.reduce((sum, p) => sum + Math.max(0, cents(p.amount_fees) - cents(p.adjusted_fees)), 0);
  const name = text(r.name, 200);
  const lines = (r.transactions ?? []).map((t) => {
    const detail = (t.variations ?? []).map((v) => [v.formatted_name, v.formatted_value].filter(Boolean).join(": ")).filter(Boolean).join(", ");
    const sku = text(t.sku, 100);
    return {
      id: etsyId(t.transaction_id),
      data: clean({
        name: text([t.title, detail].filter(Boolean).join(" – "), 300) ?? "Etsy item",
        variantId: sku ? variantBySku.get(sku) : undefined,
        quantity: Math.max(1, Math.round(t.quantity ?? 1)),
        unitPrice: cents(t.price),
        source: "etsy",
        externalId: String(t.transaction_id),
      }),
    };
  });
  return {
    id: etsyId(r.receipt_id),
    data: clean({
      channel: "etsy",
      status,
      currency: r.grandtotal?.currency_code ?? fallbackCurrency,
      subtotal: cents(r.subtotal) || undefined,
      shipping: cents(r.total_shipping_cost) || undefined,
      tax: cents(r.total_tax_cost) + cents(r.total_vat_cost) || undefined,
      discount: cents(r.discount_amt) || undefined,
      fees,
      total,
      placedAt: new Date(createdAt(r) * 1000),
      customerId: r.buyer_user_id && name ? etsyId(`buyer_${r.buyer_user_id}`) : undefined,
      customerName: name,
      ...summarizeItems(lines.map((l) => l.data as { name: string; quantity: number; variantId?: string })),
      source: "etsy",
      externalId: String(r.receipt_id),
    }),
    lines,
  };
}

/** The buyer as a client, when Etsy gives a name. */
export function mapBuyer(r: EtsyReceipt) {
  const name = text(r.name, 200);
  if (!r.buyer_user_id || !name) return null;
  return {
    id: etsyId(`buyer_${r.buyer_user_id}`),
    data: clean({ name, email: text(r.buyer_email, 320), source: "etsy", externalId: `buyer_${r.buyer_user_id}` }),
  };
}
