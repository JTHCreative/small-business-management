import { useMemo, useState } from "react";
import { Lock, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { query, where, orderBy, limit } from "firebase/firestore";
import type { Transaction } from "@sbm/schema";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import { col, type WithId } from "../data/common";
import { periodLabel, periodRange, usePeriodStats, type Period } from "../data/money";
import { useLiveQuery } from "../data/useLive";
import { money, parseDay, shortDate, titleCase } from "../lib/format";
import { Filters, PageData } from "../ui/bits";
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
  const [channel, setChannel] = useState("all");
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
        {(entries) => <SalesList entries={entries} channel={channel} setChannel={setChannel} currency={cur} />}
      </PageData>
      {adding && <EntryDialog categories={categories} defaultType="income" defaultMonth={period.kind === "month" ? period.key : undefined} onClose={() => setAdding(false)} />}
    </>
  );
}

function SalesList({ entries, channel, setChannel, currency }: { entries: WithId<Transaction>[]; channel: string; setChannel(c: string): void; currency: string }) {
  const channels = [...new Set(entries.map((e) => e.channel ?? "other"))].sort();
  const shown = channel === "all" ? entries : entries.filter((e) => (e.channel ?? "other") === channel);
  const total = shown.reduce((n, e) => n + e.amount, 0);
  return (
    <>
      {channels.length > 1 && (
        <Filters<string> label="Channel" value={channels.includes(channel) ? channel : "all"} onChange={setChannel}
          options={[{ value: "all", label: `All (${entries.length})` }, ...channels.map((c) => ({ value: c, label: `${titleCase(c)} (${entries.filter((e) => (e.channel ?? "other") === c).length})` }))]} />
      )}
      {shown.length === 0 ? <div className="card empty"><p>No sales in this period.</p></div> : (
        <div className="card table-card">
          <table className="table money-ledger">
            <thead><tr><th>Date</th><th>Sale</th><th>Channel</th><th className="right">Amount</th><th className="narrow" /></tr></thead>
            <tbody>
              {shown.map((e) => (
                <tr key={e.id}>
                  <td data-label="Date">{shortDate(parseDay(e.date))}</td>
                  <td data-label="Sale" className="primary">
                    {e.orderId ? <Link to={`/orders/${e.orderId}`}>{e.channel ? `${titleCase(e.channel)} order` : "Order"}</Link> : <span>{e.description || "Money in"}</span>}
                  </td>
                  <td data-label="Channel">{titleCase(e.channel ?? "other")}</td>
                  <td data-label="Amount" className="right num">{money(e.amount, e.currency || currency)}</td>
                  <td className="narrow right">{e.auto && <span className="muted" title="Kept in step with its order automatically"><Lock size={14} aria-label="From an order" /></span>}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="total"><td colSpan={3}>Total{channel !== "all" ? ` from ${titleCase(channel)}` : ""}</td><td className="right num">{money(total, currency)}</td><td /></tr></tfoot>
          </table>
        </div>
      )}
    </>
  );
}
