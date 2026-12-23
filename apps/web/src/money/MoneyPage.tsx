import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Lock, Plus } from "lucide-react";
import { Link, NavLink, Outlet, useOutletContext } from "react-router-dom";
import { useSessionState } from "../lib/useSessionState";
import { EXPENSE_CATEGORIES, kept as keptOf, UNCATEGORISED, type Category, type Transaction } from "@sbm/schema";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import {
  TYPE_LABEL, direction, entriesToCsv, fetchAllEntries, monthKeyOf, periodLabel, shiftMonth, useCategories, usePeriodStats,
  useTransactions, type Period, type PeriodStats, type TxType,
} from "../data/money";
import { money, parseDay, shortDate, titleCase } from "../lib/format";
import { Filters, PageData, PageTitle, explain } from "../ui/bits";
import { ColumnChart } from "../ui/ColumnChart";
import { CategoriesCard } from "./CategoriesCard";
import { EntryDialog } from "./EntryDialog";

const PAGE = 25;
type TypeFilter = "all" | TxType;
const TYPE_OPTIONS: { value: TypeFilter; label: string }[] = [
  { value: "all", label: "All" }, { value: "income", label: "Money in" }, { value: "expense", label: "Expenses" },
  { value: "fee", label: "Platform fees" }, { value: "refund", label: "Refunds" }, { value: "payout", label: "Payouts" },
];

/** A category's name, built-in (from the planner) or the business's own; "" when there is none. */
export const categoryName = (categories: WithId<Category>[], id: string | undefined) =>
  !id ? "" : EXPENSE_CATEGORIES.find((c) => c.id === id)?.name ?? categories.find((c) => c.id === id)?.name ?? "";

export type MoneyContext = { period: Period; categories: WithId<Category>[] };
/** The period and categories every Money subpage shares, from the frame around them. */
export const useMoney = () => useOutletContext<MoneyContext>();

const TABS = [
  { to: "/money", label: "Reports", end: true },
  { to: "/money/income", label: "Income" },
  { to: "/money/expenses", label: "Expenses" },
];

/**
 * The Money section: its title, the Reports / Income / Expenses tabs and the
 * month or year being looked at, shared by all three (and kept while moving
 * between them).
 */
export function MoneyLayout() {
  const { businessId } = useBusiness();
  const thisMonth = monthKeyOf(new Date());
  const [period, setPeriod] = useSessionState<Period>(`sbm.money.period.${businessId}`, { kind: "month", key: thisMonth });
  const categories = useCategories(businessId);
  const cats = useMemo(() => (categories.status === "ready" ? categories.data : []), [categories]);

  const atLatest = period.kind === "month" ? period.key >= thisMonth : period.key >= thisMonth.slice(0, 4);
  const step = (by: number) => setPeriod((p) => (p.kind === "month" ? { kind: "month", key: shiftMonth(p.key, by) } : { kind: "year", key: String(Number(p.key) + by) }));

  return (
    <section className="page page-wide">
      <div className="page-head">
        <PageTitle eyebrow="Money"><MoneyHeadline period={period} thisMonth={thisMonth} /></PageTitle>
      </div>
      <nav className="money-tabs" aria-label="Money">
        {TABS.map((t) => <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => `money-tab${isActive ? " on" : ""}`}>{t.label}</NavLink>)}
      </nav>

      <div className="period-bar">
        <div className="segmented" role="radiogroup" aria-label="Period length">
          <button role="radio" aria-checked={period.kind === "month"} className={period.kind === "month" ? "on" : ""}
            onClick={() => setPeriod((p) => (p.kind === "month" ? p : { kind: "month", key: p.key === thisMonth.slice(0, 4) ? thisMonth : `${p.key}-12` }))}>Month</button>
          <button role="radio" aria-checked={period.kind === "year"} className={period.kind === "year" ? "on" : ""}
            onClick={() => setPeriod((p) => ({ kind: "year", key: p.key.slice(0, 4) }))}>Year</button>
        </div>
        <div className="period-nav">
          <button className="icon-btn" onClick={() => step(-1)} aria-label={`Previous ${period.kind}`}><ChevronLeft size={18} aria-hidden /></button>
          <strong aria-live="polite">{periodLabel(period)}</strong>
          <button className="icon-btn" onClick={() => step(1)} disabled={atLatest} aria-label={`Next ${period.kind}`}><ChevronRight size={18} aria-hidden /></button>
        </div>
      </div>

      <Outlet context={{ period, categories: cats } satisfies MoneyContext} />
    </section>
  );
}

/** Reports: the whole picture for the period, then every entry of every kind. */
export function ReportsPage() {
  const { businessId, business, role } = useBusiness();
  const { period, categories: cats } = useMoney();
  const stats = usePeriodStats(businessId, period);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageData state={stats}>{(s) => <Overview stats={s} period={period} currency={s.currency ?? business.currency} categories={cats} />}</PageData>
      <Ledger period={period} categories={cats} onAdd={hasRole(role, "staff") ? () => setAdding(true) : undefined} />
      <CategoriesCard categories={cats} canEdit={hasRole(role, "owner")} />
      {adding && <EntryDialog categories={cats} defaultMonth={period.kind === "month" ? period.key : undefined} onClose={() => setAdding(false)} />}
    </>
  );
}

function Overview({ stats, period, currency, categories }: { stats: PeriodStats; period: Period; currency: string; categories: WithId<Category>[] }) {
  const t = stats.totals;
  const whole = (n: number) => money(n, currency, { whole: true });
  const exact = (n: number) => money(n, currency);
  const empty = t.revenue === 0 && t.expenses === 0 && t.fees === 0 && t.refunds === 0;
  const channels = Object.entries(t.byChannel).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.revenue - a.revenue);
  const catName = (id: string) => (id === UNCATEGORISED ? "Uncategorised" : categoryName(categories, id) || "Uncategorised");
  // Entries whose category was deleted fold into Uncategorised rather than showing an id.
  const byCat = new Map<string, number>();
  for (const [id, amount] of Object.entries(t.expensesByCategory)) byCat.set(catName(id), (byCat.get(catName(id)) ?? 0) + amount);
  const spending = [...byCat].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount);
  const maxChannel = Math.max(...channels.map((c) => c.revenue), 1);
  const maxSpend = Math.max(...spending.map((c) => c.amount), 1);

  return (
    <>
      <div className="card">
        <dl className="tiles tiles-wide">
          <div className="tile tile-hero"><dt>Profit</dt><dd className="num">{exact(keptOf(t))}</dd></div>
          <div className="tile"><dt>Sales</dt><dd className="num">{exact(t.revenue)}</dd><small className="muted">{t.orderCount} {t.orderCount === 1 ? "order" : "orders"}</small></div>
          {t.refunds > 0 && <div className="tile"><dt>Refunds</dt><dd className="num">−{exact(t.refunds)}</dd></div>}
          <div className="tile"><dt>Platform fees</dt><dd className="num">−{exact(t.fees)}</dd></div>
          <div className="tile"><dt>Expenses</dt><dd className="num">−{exact(t.expenses)}</dd></div>
        </dl>
        <p className="widget-foot">Profit is sales minus refunds, platform fees and expenses. It is not a tax figure.</p>
      </div>

      {empty ? (
        <div className="card empty"><p>Nothing recorded for {periodLabel(period)}.</p></div>
      ) : (
        <>
          <div className="card">
            <h2>Sales by {period.kind === "month" ? "day" : "month"}</h2>
            <ColumnChart
              title="Select a column to see its amount"
              valueLabel="Sales"
              showEvery={period.kind === "month" ? 7 : 1}
              format={exact}
              formatAxis={whole}
              columns={stats.points.map((p) => ({
                key: p.key, label: p.label, long: p.long, value: p.totals.revenue,
                detail: `${p.totals.orderCount} ${p.totals.orderCount === 1 ? "order" : "orders"}`,
              }))}
            />
          </div>

          <div className="split">
            <div className="card">
              <h2>Where sales came from</h2>
              {channels.length === 0 ? <p className="muted">No sales in this period.</p> : (
                <table className="bars">
                  <thead className="sr-only"><tr><th>Channel</th><th>Share of largest</th><th>Sales</th><th>Orders</th></tr></thead>
                  <tbody>
                    {channels.map((c) => (
                      <tr key={c.name}>
                        <th scope="row">{titleCase(c.name)}</th>
                        <td className="bar-cell"><span className="bar" style={{ width: `${Math.max((c.revenue / maxChannel) * 100, 1)}%` }} /></td>
                        <td className="num">{exact(c.revenue)}</td>
                        <td className="row-sub num">{c.orderCount} {c.orderCount === 1 ? "order" : "orders"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="card">
              <h2>Where money went</h2>
              {spending.length === 0 ? <p className="muted">No expenses in this period.</p> : (
                <table className="bars">
                  <thead className="sr-only"><tr><th>Category</th><th>Share of largest</th><th>Spent</th></tr></thead>
                  <tbody>
                    {spending.map((c) => (
                      <tr key={c.name}>
                        <th scope="row">{c.name}</th>
                        <td className="bar-cell"><span className="bar" style={{ width: `${Math.max((c.amount / maxSpend) * 100, 1)}%` }} /></td>
                        <td className="num">{exact(c.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}

function Ledger({ period, categories, onAdd }: { period: Period; categories: WithId<Category>[]; onAdd?: () => void }) {
  const { businessId, business, role } = useBusiness();
  const [type, setType] = useState<TypeFilter>("all");
  const [pageSize, setPageSize] = useState(PAGE);
  const [editing, setEditing] = useState<WithId<Transaction> | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const state = useTransactions(businessId, period, type === "all" ? undefined : type, pageSize);
  const catName = (id: string | undefined) => categoryName(categories, id);
  const isOwner = hasRole(role, "owner");

  const view = useMemo(() => {
    if (state.status !== "ready") return state;
    return { status: "ready" as const, data: { entries: state.data.slice(0, pageSize).filter((e) => !e.deletedAt), hasMore: state.data.length > pageSize } };
  }, [state, pageSize]);

  async function exportCsv() {
    setExporting(true);
    setExportError(null);
    try {
      const all = await fetchAllEntries(businessId, period);
      const blob = new Blob([entriesToCsv(all, catName)], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `money-${period.key}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setExportError(explain(e, "Couldn't build the export. Try again."));
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <div className="page-head ledger-head">
        <h2>Every entry in {periodLabel(period)}</h2>
        <div className="spacer" />
        <button className="btn" onClick={exportCsv} disabled={exporting}><Download size={16} aria-hidden /> {exporting ? "Preparing…" : "Export CSV"}</button>
        {onAdd && <button className="btn btn-primary" onClick={onAdd}><Plus size={16} aria-hidden /> Add entry</button>}
      </div>
      {exportError && <p className="form-error" role="alert">{exportError}</p>}
      <Filters<TypeFilter> label="Type" value={type} options={TYPE_OPTIONS} onChange={(v) => { setType(v); setPageSize(PAGE); }} />

      <PageData state={view}>
        {({ entries, hasMore }) => entries.length === 0 ? (
          <div className="card empty"><p>{type === "all" ? "No entries in this period." : "No entries of this type in this period."}</p></div>
        ) : (
          <>
            <div className="card table-card">
              <table className="table money-ledger">
                <thead><tr><th>Date</th><th>What</th><th>Type</th><th>Category</th><th className="right amount-col">Amount</th><th className="narrow" /></tr></thead>
                <tbody>
                  {entries.map((e) => {
                    const dir = direction(e.type);
                    return (
                      <tr key={e.id}>
                        <td data-label="Date">{shortDate(parseDay(e.date))}</td>
                        <td data-label="What" className="primary">
                          {e.orderId ? <Link to={`/orders/${e.orderId}`}>{e.type === "fee" ? `Fee on ${titleCase(e.channel ?? "an")} order` : e.channel ? `${titleCase(e.channel)} order` : "Order"}</Link> : <span>{e.description || TYPE_LABEL[e.type]}</span>}
                        </td>
                        <td data-label="Type">{TYPE_LABEL[e.type]}</td>
                        <td data-label="Category">{catName(e.categoryId) || <span className="muted">–</span>}</td>
                        <td data-label="Total" className={`right num amount-col${dir > 0 ? " money-in" : dir < 0 ? " money-out" : ""}`}>{dir > 0 ? "+" : dir < 0 ? "−" : ""}{money(e.amount, e.currency || business.currency)}</td>
                        <td data-label="Action" className="narrow right">
                          {e.auto
                            ? <span className="muted" title="Kept in step with its order automatically"><Lock size={14} aria-label="Automatic entry" /></span>
                            : isOwner && <button className="btn btn-sm" onClick={() => setEditing(e)}>Edit</button>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {hasMore && <button className="btn load-more" onClick={() => setPageSize((n) => n + PAGE)}>Load more</button>}
          </>
        )}
      </PageData>

      {editing && <EntryDialog entry={editing} categories={categories} onClose={() => setEditing(null)} />}
    </>
  );
}

/** "december, so far." for the period still running; past periods are just named. */
function MoneyHeadline({ period, thisMonth }: { period: Period; thisMonth: string }) {
  const current = period.kind === "month" ? period.key === thisMonth : period.key === thisMonth.slice(0, 4);
  if (!current) return <>{periodLabel(period)}.</>;
  const name = period.kind === "month"
    ? parseDay(`${period.key}-01`).toLocaleDateString(undefined, { month: "long" })
    : period.key;
  return <>{name}, <span className="accent-word">so far.</span></>;
}
