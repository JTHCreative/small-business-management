import { useMemo, useState } from "react";
import { Lock, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { Timestamp, query, where, orderBy, limit } from "firebase/firestore";
import type { Order, Transaction } from "@sbm/schema";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import { col, type WithId } from "../data/common";
import { periodLabel, periodRange, usePeriodStats, type Period } from "../data/money";
import { useLiveQuery } from "../data/useLive";
import { money, parseDay, shortDate, titleCase } from "../lib/format";
import { PageData } from "../ui/bits";
import { Select } from "../ui/Select";
import { useCatalog } from "../data/inventory";
import { useEvents } from "../data/events";
import { useOrderTags } from "../data/orders";
import { eventLabel } from "../orders/EventPicker";
import { DateFilterButton, TagFilterButton } from "../orders/FilterButtons";
import { ANY_DATE, NO_TAGS, isDateActive, matchesDate, matchesTags, type DateFilter, type TagFilter } from "../orders/filters";
import { EntryDialog } from "./EntryDialog";
import { useMoney } from "./MoneyPage";

/** Money in for a period, newest first: the sales the server records from orders, and income added by hand. */
function useIncome(businessId: string, p: Period) {
  const { from, to } = periodRange(p);
  const state = useLiveQuery<Transaction>(
    () => query(col(businessId, "transactions"), where("type", "==", "income"), where("date", ">=", from), where("date", "<=", to), orderBy("date", "desc"), limit(1000)),
    [businessId, from, to],
  );
  return useMemo(() => (state.status !== "ready" ? state : { status: "ready" as const, data: state.data.filter((e) => !e.deletedAt) }), [state]);
}

/**
 * Income: every sale from every channel (Square, Etsy, markets, the website,
 * hand-entered orders) for the period, what the platforms kept, and what came
 * in by channel.
 */
export function IncomePage() {
  const { businessId, business, role } = useBusiness();
  const { period, categories } = useMoney();
  const stats = usePeriodStats(businessId, period);
  const income = useIncome(businessId, period);
  const [adding, setAdding] = useState(false);
  const cur = business.currency;
  const exact = (n: number) => money(n, cur);

  return (
    <>
      <PageData state={stats}>
        {(s) => {
          const t = s.totals;
          const afterFees = t.revenue - t.refunds - t.fees;
          const channels = Object.entries(t.byChannel).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.revenue - a.revenue);
          const max = Math.max(...channels.map((c) => c.revenue), 1);
          return (
            <>
              <div className="card">
                <dl className="tiles tiles-wide">
                  <div className="tile tile-hero"><dt>Sales</dt><dd className="num">{exact(t.revenue)}</dd><small className="muted">{t.orderCount} {t.orderCount === 1 ? "order" : "orders"}</small></div>
                  <div className="tile"><dt>Average order</dt><dd className="num">{t.orderCount ? exact(Math.round(t.revenue / t.orderCount)) : "–"}</dd></div>
                  {t.refunds > 0 && <div className="tile"><dt>Refunds</dt><dd className="num">−{exact(t.refunds)}</dd></div>}
                  <div className="tile"><dt>Platform fees</dt><dd className="num">−{exact(t.fees)}</dd><small className="muted">{t.revenue ? `${((t.fees / t.revenue) * 100).toFixed(1)}% of sales` : ""}</small></div>
                  <div className="tile"><dt>After fees</dt><dd className="num">{exact(afterFees)}</dd></div>
                </dl>
                <p className="widget-foot">Sales from Square and Etsy arrive with their orders. Money in that isn't an order can be added by hand.</p>
              </div>
              <div className="card">
                <h2>Sales by channel</h2>
                {channels.length === 0 ? <p className="muted">No sales in {periodLabel(period)}.</p> : (
                  <table className="bars">
                    <thead className="sr-only"><tr><th>Channel</th><th>Share of largest</th><th>Sales</th><th>Orders</th><th>Share of sales</th></tr></thead>
                    <tbody>
                      {channels.map((c) => (
                        <tr key={c.name}>
                          <th scope="row">{titleCase(c.name)}</th>
                          <td className="bar-cell"><span className="bar" style={{ width: `${Math.max((c.revenue / max) * 100, 1)}%` }} /></td>
                          <td className="num">{exact(c.revenue)}</td>
                          <td className="row-sub num">{c.orderCount} {c.orderCount === 1 ? "order" : "orders"}</td>
                          <td className="row-sub num">{t.revenue ? `${Math.round((c.revenue / t.revenue) * 100)}%` : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          );
        }}
      </PageData>

      <div className="page-head ledger-head">
        <h2>Every sale in {periodLabel(period)}</h2>
        <div className="spacer" />
        {hasRole(role, "staff") && <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={16} aria-hidden /> Add income</button>}
      </div>
      <PageData state={income}>
        {(entries) => <SalesList entries={entries} period={period} currency={cur} />}
      </PageData>
      {adding && <EntryDialog categories={categories} defaultType="income" defaultMonth={period.kind === "month" ? period.key : undefined} onClose={() => setAdding(false)} />}
    </>
  );
}

/** The orders placed in a period, by id, so each sale can be filtered by what its order holds. A day either side covers time zones. */
function usePeriodOrders(businessId: string, p: Period) {
  const { from, to } = periodRange(p);
  const start = Timestamp.fromDate(new Date(parseDay(from).getTime() - 86_400_000));
  const end = Timestamp.fromDate(new Date(parseDay(to).getTime() + 2 * 86_400_000));
  const state = useLiveQuery<Order>(
    () => query(col(businessId, "orders"), where("placedAt", ">=", start), where("placedAt", "<", end), orderBy("placedAt", "desc"), limit(3000)),
    [businessId, from, to],
  );
  return useMemo(() => new Map(state.status === "ready" ? state.data.map((o) => [o.id, o]) : []), [state]);
}

/**
 * Every sale in the period, with the Orders filters: item, event, channel,
 * dates (within the period picked above) and tags. Money in that isn't an
 * order shows only while no item, event or tag is chosen.
 */
function SalesList({ entries, period, currency }: { entries: WithId<Transaction>[]; period: Period; currency: string }) {
  const { businessId } = useBusiness();
  const orders = usePeriodOrders(businessId, period);
  const [item, setItem] = useState("");
  const [eventId, setEventId] = useState("");
  const [channel, setChannel] = useState("all");
  const [dates, setDates] = useState<DateFilter>(ANY_DATE);
  const [tagFilter, setTagFilter] = useState<TagFilter>(NO_TAGS);
  const catalog = useCatalog(businessId);
  const itemOptions = useMemo(() => (catalog.status === "ready"
    ? catalog.data.rows.map((r) => ({ value: r.variant.id, label: [r.product.name, r.variant.name].filter(Boolean).join(" – ") || r.variant.sku }))
    : []), [catalog]);
  const eventsState = useEvents(businessId);
  const events = useMemo(() => (eventsState.status === "ready" ? eventsState.data.filter((e) => !e.deletedAt) : []), [eventsState]);
  const eventNames = useMemo(() => new Map(events.map((e) => [e.id, e.name])), [events]);
  const tagsState = useOrderTags(businessId);
  const allTags = useMemo(() => (tagsState.status === "ready" ? tagsState.data.map((t) => t.name) : [])
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })), [tagsState]);
  const channels = [...new Set(entries.map((e) => e.channel ?? "other"))].sort();

  const byOrder = !!item || !!eventId || tagFilter.tags.length > 0;
  const shown = entries.filter((e) => {
    if (channel !== "all" && (e.channel ?? "other") !== channel) return false;
    if (!matchesDate(dates, parseDay(e.date))) return false;
    if (!byOrder) return true;
    const o = e.orderId ? orders.get(e.orderId) : undefined;
    if (!o) return false;
    return (!item || (o.itemKeys ?? []).includes(item)) && (!eventId || o.eventId === eventId) && matchesTags(tagFilter, o.tags);
  });
  const total = shown.reduce((n, e) => n + e.amount, 0);
  const filtered = byOrder || channel !== "all" || isDateActive(dates);

  return (
    <>
      <div className="filter-row">
        <Select aria-label="Item" className={item ? "is-active" : undefined} value={item} onChange={(e) => setItem(e.target.value)}>
          <option value="">All items</option>
          {itemOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
        <Select aria-label="Event" className={eventId ? "is-active" : undefined} value={eventId} onChange={(e) => setEventId(e.target.value)}>
          <option value="">All events</option>
          {events.map((e) => <option key={e.id} value={e.id}>{eventLabel(e)}</option>)}
        </Select>
        <Select aria-label="Channel" className={channel !== "all" ? "is-active" : undefined} value={channels.includes(channel) ? channel : "all"} onChange={(e) => setChannel(e.target.value)}>
          <option value="all">All channels</option>
          {channels.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}
        </Select>
        <DateFilterButton value={dates} onChange={setDates} />
        <TagFilterButton value={tagFilter} allTags={allTags} onChange={setTagFilter} />
      </div>
      {isDateActive(dates) && <p className="muted small">Dates narrow the sales within {periodLabel(period)}. Pick Year above to choose across a whole year.</p>}
      {shown.length === 0 ? <div className="card empty"><p>{filtered ? "No sales match these filters." : "No sales in this period."}</p></div> : (
        <div className="card table-card">
          <table className="table money-ledger">
            <thead><tr><th>Date</th><th>Sale</th><th>Client</th><th>Channel</th><th className="right amount-col">Amount</th><th className="narrow" /></tr></thead>
            <tbody>
              {shown.map((e) => {
                const o = e.orderId ? orders.get(e.orderId) : undefined;
                return (
                  <tr key={e.id}>
                    <td data-label="Date">{shortDate(parseDay(e.date))}</td>
                    <td data-label="Sale" className="primary">
                      {e.orderId ? <Link to={`/orders/${e.orderId}`}>{e.channel ? `${titleCase(e.channel)} order` : "Order"}</Link> : <span>{e.description || "Money in"}</span>}
                      {o?.eventId && <span className="row-sub"> · {eventNames.get(o.eventId) ?? "Event"}</span>}
                    </td>
                    <td data-label="Client">{o?.customerName || (e.orderId ? "Walk-up sale" : <span className="muted">–</span>)}</td>
                    <td data-label="Channel">{titleCase(e.channel ?? "other")}</td>
                    <td data-label="Amount" className="right num amount-col money-in">{money(e.amount, e.currency || currency)}</td>
                    <td className="narrow right">{e.auto && <span className="muted" title="Kept in step with its order automatically"><Lock size={14} aria-label="From an order" /></span>}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot><tr className="total"><td colSpan={4}>{filtered ? `Total of ${shown.length} matching ${shown.length === 1 ? "sale" : "sales"}` : "Total"}</td><td className="right num amount-col">{money(total, currency)}</td><td /></tr></tfoot>
          </table>
        </div>
      )}
    </>
  );
}
