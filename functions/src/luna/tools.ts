/**
 * What the assistant can look up. Every tool is read-only and takes the
 * business from the server's own context, never from the model, so the model
 * cannot ask about another business however it is prompted.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { Timestamp, type Firestore, type Query } from "firebase-admin/firestore";
import { z } from "zod";
import { addTotals, emptyTotals, kept, UNCATEGORISED, type Role, type Totals } from "@sbm/schema";

export type ToolContext = { db: Firestore; businessId: string; role: Role; currency: string; timezone: string; today: string };
type Tool = Anthropic.Beta.BetaTool;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const YEAR = /^\d{4}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = z.string().regex(DAY);
const ORDER_STATUSES = ["open", "paid", "shipped", "completed", "cancelled", "refunded"] as const;
const CHANNELS = ["square", "etsy", "website", "market", "wholesale", "other"] as const;

/** Money for the model: a plain decimal string, so it never has to convert cents. */
const amount = (minor: number | undefined) => ((minor ?? 0) / 100).toFixed(2);
const dayOf = (v: unknown, tz: string) =>
  v instanceof Timestamp ? new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(v.toDate()) : null;
const dayStart = (d: string) => Timestamp.fromDate(new Date(`${d}T00:00:00Z`));

type Def<S extends z.ZodTypeAny> = {
  tool: Tool;
  input: S;
  /** Money tools are hidden from viewers, matching the security rules. */
  staffOnly?: boolean;
  summary: (input: z.infer<S>) => string;
  run: (ctx: ToolContext, input: z.infer<S>) => Promise<unknown>;
};
const def = <S extends z.ZodTypeAny>(d: Def<S>) => d;
const schema = (properties: Record<string, unknown>, required: string[]): Tool["input_schema"] =>
  ({ type: "object", properties, required, additionalProperties: false });
const nullable = (type: string, description: string, extra: object = {}) => ({ type: [type, "null"], description, ...extra });

function totalsView(t: Totals, names: Map<string, string>) {
  // Categories that were deleted fold into Uncategorised, so sum by name in cents first.
  const cents = new Map<string, number>();
  for (const [id, v] of Object.entries(t.expensesByCategory)) {
    const name = id === UNCATEGORISED ? "Uncategorised" : names.get(id) ?? "Uncategorised";
    cents.set(name, (cents.get(name) ?? 0) + v);
  }
  const spending = Object.fromEntries([...cents].map(([name, v]) => [name, amount(v)]));
  return {
    sales: amount(t.revenue), refunds: amount(t.refunds), platform_fees: amount(t.fees), expenses: amount(t.expenses),
    kept: amount(kept(t)), orders: t.orderCount,
    sales_by_channel: Object.fromEntries(Object.entries(t.byChannel).map(([k, v]) => [k, { sales: amount(v.revenue), orders: v.orderCount }])),
    expenses_by_category: spending,
  };
}

const moneySummary = def({
  staffOnly: true,
  input: z.object({ period: z.string().refine((p) => MONTH.test(p) || YEAR.test(p)) }),
  tool: {
    name: "get_money_summary",
    description: "Totals for one calendar month or one calendar year: sales, refunds, platform fees, expenses, what was kept (sales minus refunds, fees and expenses), order count, sales by channel and expenses by category. Use this for any question about how the business did, income, spending or profit over a month or year. Call it once per period to compare periods.",
    strict: true,
    input_schema: schema({ period: { type: "string", description: "A month as YYYY-MM or a year as YYYY, e.g. 2026-12 or 2026." } }, ["period"]),
  },
  summary: (i) => `Checked the money for ${i.period}`,
  async run(ctx, { period }) {
    const root = ctx.db.collection(`businesses/${ctx.businessId}/stats`);
    const cats = await ctx.db.collection(`businesses/${ctx.businessId}/categories`).get();
    const names = new Map(cats.docs.map((d) => [d.id, String(d.get("name"))]));
    let totals: Totals;
    if (MONTH.test(period)) {
      const snap = await root.doc(`month_${period}`).get();
      totals = snap.exists ? ({ ...emptyTotals(), ...snap.data() } as Totals) : emptyTotals();
    } else {
      const ids = Array.from({ length: 12 }, (_, i) => root.doc(`month_${period}-${String(i + 1).padStart(2, "0")}`));
      totals = addTotals((await ctx.db.getAll(...ids)).filter((s) => s.exists).map((s) => s.data() as Totals));
    }
    return { period, currency: ctx.currency, ...totalsView(totals, names), note: period >= ctx.today.slice(0, period.length) ? "This period is still in progress." : undefined };
  },
});

const dailySales = def({
  staffOnly: true,
  input: z.object({ month: z.string().regex(MONTH) }),
  tool: {
    name: "get_daily_sales",
    description: "Sales and order count for each day of one month. Use it to find the best or worst day, to look at a particular week, or to describe a trend within a month. Days with no sales are omitted.",
    strict: true,
    input_schema: schema({ month: { type: "string", description: "The month as YYYY-MM." } }, ["month"]),
  },
  summary: (i) => `Looked at each day of ${i.month}`,
  async run(ctx, { month }) {
    const root = ctx.db.collection(`businesses/${ctx.businessId}/stats`);
    const [y, m] = month.split("-").map(Number);
    const count = new Date(y, m, 0).getDate();
    const snaps = await ctx.db.getAll(...Array.from({ length: count }, (_, i) => root.doc(`daily_${month}-${String(i + 1).padStart(2, "0")}`)));
    const days = snaps.filter((s) => s.exists && ((s.get("revenue") as number) > 0 || (s.get("expenses") as number) > 0))
      .map((s) => ({ date: s.get("key") as string, sales: amount(s.get("revenue")), orders: s.get("orderCount") as number, expenses: amount(s.get("expenses")) }));
    return { month, currency: ctx.currency, days };
  },
});

const listOrders = def({
  input: z.object({
    status: z.enum(ORDER_STATUSES).nullable(), channel: z.enum(CHANNELS).nullable(),
    from: day.nullable(), to: day.nullable(), limit: z.number().int().min(1).max(25),
  }),
  tool: {
    name: "list_orders",
    description: "Orders, newest first, optionally filtered by status, sales channel and date range. Statuses: open means unpaid; paid means paid and waiting to ship; shipped; completed; cancelled; refunded. Use status paid to answer what needs shipping. Returns at most 25; has_more says whether older ones were left out.",
    strict: true,
    input_schema: schema({
      status: nullable("string", "Only orders with this status, or null for any.", { enum: [...ORDER_STATUSES, null] }),
      channel: nullable("string", "Only orders from this sales channel, or null for any.", { enum: [...CHANNELS, null] }),
      from: nullable("string", "Earliest order date, YYYY-MM-DD, or null."),
      to: nullable("string", "Latest order date, YYYY-MM-DD, or null."),
      limit: { type: "integer", description: "How many to return, 1 to 25." },
    }, ["status", "channel", "from", "to", "limit"]),
  },
  summary: (i) => (i.status === "paid" ? "Checked orders waiting to ship" : "Looked through orders"),
  async run(ctx, i) {
    let q: Query = ctx.db.collection(`businesses/${ctx.businessId}/orders`);
    if (i.status) q = q.where("status", "==", i.status);
    if (i.channel) q = q.where("channel", "==", i.channel);
    if (i.from) q = q.where("placedAt", ">=", dayStart(i.from));
    // Dates are filtered a day wide and then trimmed in the business's time zone.
    if (i.to) q = q.where("placedAt", "<", Timestamp.fromMillis(dayStart(i.to).toMillis() + 2 * 86_400_000));
    const snap = await q.orderBy("placedAt", "desc").limit(i.limit + 15).get();
    const rows = snap.docs.filter((d) => !d.get("deletedAt")).map((d) => ({
      id: d.id, date: dayOf(d.get("placedAt"), ctx.timezone), customer: (d.get("customerName") as string) || "Walk-up sale",
      channel: d.get("channel") as string, status: d.get("status") as string, total: amount(d.get("total")),
    })).filter((r) => (!i.from || (r.date ?? "") >= i.from) && (!i.to || (r.date ?? "") <= i.to));
    return { currency: ctx.currency, orders: rows.slice(0, i.limit), has_more: rows.length > i.limit || snap.size === i.limit + 15 };
  },
});

const getOrder = def({
  input: z.object({ order_id: z.string().min(1).max(200).regex(/^[^/]+$/) }),
  tool: {
    name: "get_order",
    description: "One order in full: its items, quantities, prices, totals, fees, shipment details and team notes. Use an id returned by list_orders.",
    strict: true,
    input_schema: schema({ order_id: { type: "string", description: "The order id from list_orders." } }, ["order_id"]),
  },
  summary: () => "Opened an order",
  async run(ctx, { order_id }) {
    const ref = ctx.db.doc(`businesses/${ctx.businessId}/orders/${order_id}`);
    const [snap, lines] = await Promise.all([ref.get(), ref.collection("lines").get()]);
    if (!snap.exists) return { error: "No order with that id." };
    const o = snap.data()!;
    return {
      id: snap.id, date: dayOf(o.placedAt, ctx.timezone), customer: o.customerName || "Walk-up sale", channel: o.channel, status: o.status,
      currency: o.currency ?? ctx.currency, subtotal: amount(o.subtotal), discount: amount(o.discount), shipping: amount(o.shipping), tax: amount(o.tax),
      total: amount(o.total), platform_fees: amount(o.fees),
      items: lines.docs.map((l) => ({ name: l.get("name") as string, quantity: l.get("quantity") as number, price_each: amount(l.get("unitPrice")) })),
      shipment: o.fulfilment ? { carrier: o.fulfilment.carrier ?? null, tracking: o.fulfilment.trackingNumber ?? null, shipped_on: dayOf(o.fulfilment.shippedAt, ctx.timezone) } : null,
      team_notes: o.notes || null,
    };
  },
});

const getStock = def({
  input: z.object({ show: z.enum(["all", "low", "out"]), search: z.string().max(100).nullable() }),
  tool: {
    name: "get_stock",
    description: "Products with how many are on hand across all places they are kept. show=low returns items at or below their reorder point, show=out returns items with none left, show=all returns everything. Use search to find a product by part of its name or SKU. Use this for any question about inventory, what is running low, or what needs reordering.",
    strict: true,
    input_schema: schema({
      show: { type: "string", enum: ["all", "low", "out"], description: "Which items to return." },
      search: nullable("string", "Part of a product name or SKU, or null for no search."),
    }, ["show", "search"]),
  },
  summary: (i) => (i.show === "low" ? "Checked what's running low" : i.show === "out" ? "Checked what's out of stock" : "Checked stock levels"),
  async run(ctx, { show, search }) {
    const root = `businesses/${ctx.businessId}`;
    const [products, variants, levels] = await Promise.all([
      ctx.db.collection(`${root}/products`).get(), ctx.db.collection(`${root}/variants`).get(), ctx.db.collection(`${root}/stockLevels`).get(),
    ]);
    const product = new Map(products.docs.filter((d) => !d.get("deletedAt") && d.get("status") !== "archived").map((d) => [d.id, d.get("name") as string]));
    const byVariant = new Map<string, { quantity: number; reorder: number }[]>();
    for (const l of levels.docs) {
      if (l.get("deletedAt")) continue;
      const id = l.get("variantId") as string;
      byVariant.set(id, [...(byVariant.get(id) ?? []), { quantity: l.get("quantity") as number, reorder: (l.get("reorderPoint") as number) ?? 0 }]);
    }
    const term = search?.trim().toLowerCase();
    const items = variants.docs.filter((v) => !v.get("deletedAt") && product.has(v.get("productId"))).map((v) => {
      const own = byVariant.get(v.id) ?? [];
      const onHand = own.reduce((n, l) => n + l.quantity, 0);
      const state = onHand <= 0 ? "out" : own.some((l) => l.reorder > 0 && l.quantity <= l.reorder) ? "low" : "ok";
      const name = [product.get(v.get("productId")), v.get("name")].filter(Boolean).join(" - ");
      return { name, sku: v.get("sku") as string, on_hand: onHand, reorder_at: Math.max(0, ...own.map((l) => l.reorder)) || null, state, price: amount(v.get("price")) };
    }).filter((i) => (show === "all" || i.state === show) && (!term || `${i.name} ${i.sku}`.toLowerCase().includes(term)))
      .sort((a, b) => a.on_hand - b.on_hand || a.name.localeCompare(b.name));
    return { currency: ctx.currency, count: items.length, items: items.slice(0, 60), truncated: items.length > 60 };
  },
});

const listEntries = def({
  staffOnly: true,
  input: z.object({ from: day, to: day, type: z.enum(["income", "expense", "fee", "refund", "payout"]).nullable(), limit: z.number().int().min(1).max(40) }),
  tool: {
    name: "list_ledger_entries",
    description: "Individual money entries in a date range, newest first: expenses, platform fees, refunds, payouts and income. Use it when the person asks what a total is made of, e.g. what the expenses were. For totals alone, prefer get_money_summary.",
    strict: true,
    input_schema: schema({
      from: { type: "string", description: "First date, YYYY-MM-DD." }, to: { type: "string", description: "Last date, YYYY-MM-DD." },
      type: nullable("string", "Only this kind of entry, or null for all.", { enum: ["income", "expense", "fee", "refund", "payout", null] }),
      limit: { type: "integer", description: "How many to return, 1 to 40." },
    }, ["from", "to", "type", "limit"]),
  },
  summary: (i) => (i.type === "expense" ? "Looked through expenses" : "Looked through the ledger"),
  async run(ctx, i) {
    let q: Query = ctx.db.collection(`businesses/${ctx.businessId}/transactions`);
    if (i.type) q = q.where("type", "==", i.type);
    const [snap, cats] = await Promise.all([
      q.where("date", ">=", i.from).where("date", "<=", i.to).orderBy("date", "desc").limit(i.limit + 1).get(),
      ctx.db.collection(`businesses/${ctx.businessId}/categories`).get(),
    ]);
    const names = new Map(cats.docs.map((d) => [d.id, d.get("name") as string]));
    const rows = snap.docs.filter((d) => !d.get("deletedAt")).map((d) => ({
      date: d.get("date") as string, type: d.get("type") as string, amount: amount(d.get("amount")),
      what: (d.get("description") as string) || null, category: names.get(d.get("categoryId")) ?? null, order_id: (d.get("orderId") as string) ?? null,
    }));
    return { currency: ctx.currency, entries: rows.slice(0, i.limit), has_more: rows.length > i.limit };
  },
});

const bestSellers = def({
  input: z.object({ from: day, to: day }),
  tool: {
    name: "get_best_sellers",
    description: "Units sold and sales value per item across paid, shipped and completed orders in a date range, best first. Use it for what sold best or worst, or how many of something sold. Looks at up to 300 orders; truncated says whether the range held more.",
    strict: true,
    input_schema: schema({ from: { type: "string", description: "First date, YYYY-MM-DD." }, to: { type: "string", description: "Last date, YYYY-MM-DD." } }, ["from", "to"]),
  },
  summary: () => "Worked out what sold best",
  async run(ctx, { from, to }) {
    const snap = await ctx.db.collection(`businesses/${ctx.businessId}/orders`)
      .where("placedAt", ">=", dayStart(from)).where("placedAt", "<", Timestamp.fromMillis(dayStart(to).toMillis() + 2 * 86_400_000))
      .orderBy("placedAt", "desc").limit(300).get();
    const sales = snap.docs.filter((d) => {
      const on = dayOf(d.get("placedAt"), ctx.timezone) ?? "";
      return !d.get("deletedAt") && ["paid", "shipped", "completed"].includes(d.get("status")) && on >= from && on <= to;
    });
    const lines = await Promise.all(sales.map((d) => d.ref.collection("lines").get()));
    const items = new Map<string, { units: number; value: number }>();
    for (const l of lines.flatMap((s) => s.docs)) {
      const name = l.get("name") as string;
      const cur = items.get(name) ?? { units: 0, value: 0 };
      items.set(name, { units: cur.units + (l.get("quantity") as number), value: cur.value + (l.get("quantity") as number) * (l.get("unitPrice") as number) });
    }
    const ranked = [...items].map(([name, v]) => ({ name, units: v.units, sales: amount(v.value) })).sort((a, b) => b.units - a.units || a.name.localeCompare(b.name));
    return { currency: ctx.currency, orders_counted: sales.length, items: ranked.slice(0, 40), truncated: snap.size === 300 };
  },
});

const comingUp = def({
  input: z.object({ days: z.number().int().min(1).max(120) }),
  tool: {
    name: "get_coming_up",
    description: "What is due soon: unfinished partner deliverables, social posts scheduled, and (for staff and owners) legal documents expiring, from today up to the given number of days ahead. Overdue deliverables are included. Use it for what is coming up, deadlines, or what needs attention.",
    strict: true,
    input_schema: schema({ days: { type: "integer", description: "How many days ahead to look, 1 to 120." } }, ["days"]),
  },
  summary: () => "Checked what's coming up",
  async run(ctx, { days }) {
    const root = `businesses/${ctx.businessId}`;
    const until = new Date(`${ctx.today}T00:00:00Z`);
    until.setUTCDate(until.getUTCDate() + days);
    const end = until.toISOString().slice(0, 10);
    const staff = ctx.role !== "viewer";
    const [deliverables, posts, legal] = await Promise.all([
      ctx.db.collectionGroup("deliverables").where("businessId", "==", ctx.businessId).where("done", "==", false).where("dueOn", "<=", end).orderBy("dueOn").limit(30).get(),
      ctx.db.collection(`${root}/socialPosts`).where("status", "==", "scheduled").orderBy("scheduledFor").limit(30).get(),
      staff ? ctx.db.collection(`${root}/legalDocs`).where("expiresOn", "<=", end).orderBy("expiresOn").limit(20).get() : null,
    ]);
    return {
      today: ctx.today, through: end,
      partner_deliverables: deliverables.docs.map((d) => ({ what: d.get("title") as string, due: d.get("dueOn") as string, owed_by: d.get("owedBy") === "us" ? "the business" : "the partner", overdue: (d.get("dueOn") as string) < ctx.today })),
      scheduled_posts: posts.docs.map((d) => ({ platform: d.get("platform") as string, when: dayOf(d.get("scheduledFor"), ctx.timezone), caption: String(d.get("caption") ?? "").slice(0, 140) }))
        .filter((p) => p.when !== null && p.when >= ctx.today && p.when <= end),
      legal_renewals: legal ? legal.docs.filter((d) => !d.get("deletedAt")).map((d) => ({ document: d.get("title") as string, expires: d.get("expiresOn") as string, expired: (d.get("expiresOn") as string) < ctx.today })) : "not available to this person",
    };
  },
});

const ALL = [moneySummary, dailySales, listOrders, getOrder, getStock, listEntries, bestSellers, comingUp] as Def<z.ZodTypeAny>[];

/** The tools this person may use, in a fixed order so the request prefix stays cacheable. */
export function toolsFor(role: Role) {
  const allowed = ALL.filter((d) => !d.staffOnly || role !== "viewer");
  const byName = new Map(allowed.map((d) => [d.tool.name, d]));
  return {
    definitions: allowed.map((d) => d.tool),
    /** Run one tool call. Never throws: a failure becomes an error result the model can read. */
    async run(ctx: ToolContext, name: string, input: unknown): Promise<{ content: string; isError: boolean; summary?: string }> {
      const d = byName.get(name);
      if (!d) return { content: "That tool is not available.", isError: true };
      const parsed = d.input.safeParse(input);
      if (!parsed.success) return { content: `Invalid input: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`, isError: true };
      try {
        return { content: JSON.stringify(await d.run(ctx, parsed.data)), isError: false, summary: d.summary(parsed.data) };
      } catch (e) {
        console.error(`assistant tool ${name} failed`, e);
        return { content: "That lookup failed. Tell the person you could not get this information right now.", isError: true };
      }
    },
  };
}
