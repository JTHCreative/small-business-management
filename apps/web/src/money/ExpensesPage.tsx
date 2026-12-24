import { useMemo, useState } from "react";
import { Lock, Plus, Upload } from "lucide-react";
import { Link } from "react-router-dom";
import { costPerUnit, pinLineCosts, type Transaction } from "@sbm/schema";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { expenseCategories, pinCostRows, setPackingPerPin, useExpenses, usePinOrders, type PinCostRow } from "../data/expenses";
import { useUser } from "../auth/AuthProvider";
import { moneyInput, parseMoney } from "../lib/money";
import { useCatalog } from "../data/inventory";
import { periodLabel } from "../data/money";
import { money, parseDay, shortDate } from "../lib/format";
import { Filters, PageData, explain } from "../ui/bits";
import { ExpenseDialog } from "./ExpenseDialog";
import { ImportDialog } from "./ImportDialog";
import { useMoney } from "./MoneyPage";

/**
 * Expenses: what the business spent in the period, by the planner's categories
 * (pin production, packaging, backing cards, tools, postage, ads…), every
 * expense with what each unit cost, and what each pin costs to make.
 */
export function ExpensesPage() {
  const { businessId, business, role } = useBusiness();
  const { period, categories } = useMoney();
  const expenses = useExpenses(businessId, period);
  const [category, setCategory] = useState("all");
  const [editing, setEditing] = useState<WithId<Transaction> | "new" | null>(null);
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState<string | null>(null);
  const cats = useMemo(() => expenseCategories(categories), [categories]);
  const catName = (id: string | undefined) => cats.find((c) => c.id === id)?.name ?? "Uncategorised";
  const exact = (n: number) => money(n, business.currency);
  const vendors = useMemo(() => (expenses.status === "ready"
    ? [...new Set(expenses.data.map((e) => e.vendor).filter(Boolean) as string[])].sort() : []), [expenses]);
  const canAdd = hasRole(role, "staff");
  const isOwner = hasRole(role, "owner");

  return (
    <>
      <PageData state={expenses}>
        {(list) => {
          const total = list.reduce((n, e) => n + e.amount, 0);
          const byCat = new Map<string, number>();
          for (const e of list) byCat.set(e.categoryId || "", (byCat.get(e.categoryId || "") ?? 0) + e.amount);
          const rows = [...byCat].map(([id, amount]) => ({ id, name: catName(id), amount })).sort((a, b) => b.amount - a.amount);
          const max = Math.max(...rows.map((r) => r.amount), 1);
          const shown = category === "all" ? list : list.filter((e) => (e.categoryId || "") === category);
          return (
            <>
              <div className="split">
                <div className="card">
                  <dl className="tiles">
                    <div className="tile tile-hero"><dt>Spent</dt><dd className="num">{exact(total)}</dd><small className="muted">{list.length} {list.length === 1 ? "expense" : "expenses"} in {periodLabel(period)}</small></div>
                    <div className="tile"><dt>Pin production</dt><dd className="num">{exact(byCat.get("pin-production") ?? 0)}</dd></div>
                    <div className="tile"><dt>Packaging and cards</dt><dd className="num">{exact((byCat.get("packaging") ?? 0) + (byCat.get("backing-cards") ?? 0))}</dd></div>
                    <div className="tile"><dt>Sticker production</dt><dd className="num">{exact(byCat.get("stickers") ?? 0)}</dd></div>
                  </dl>
                  <p className="widget-foot">Platform fees on sales are on the Income tab; they come out of each sale.</p>
                </div>
                <div className="card">
                  <h2>Where money went</h2>
                  {rows.length === 0 ? <p className="muted">No expenses in {periodLabel(period)}.</p> : (
                    <table className="bars">
                      <thead className="sr-only"><tr><th>Category</th><th>Share of largest</th><th>Spent</th></tr></thead>
                      <tbody>
                        {rows.map((r) => (
                          <tr key={r.id} title={cats.find((c) => c.id === r.id)?.hint}>
                            <th scope="row">{r.name}</th>
                            <td className="bar-cell"><span className="bar" style={{ width: `${Math.max((r.amount / max) * 100, 1)}%` }} /></td>
                            <td className="num">{exact(r.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              <div className="page-head ledger-head">
                <h2>Every expense in {periodLabel(period)}</h2>
                <div className="spacer" />
                {isOwner && <button className="btn" onClick={() => { setImported(null); setImporting(true); }}><Upload size={16} aria-hidden /> Import</button>}
                {canAdd && <button className="btn btn-primary" onClick={() => setEditing("new")}><Plus size={16} aria-hidden /> Add expense</button>}
              </div>
              {imported && <div className="notice" role="status">{imported} Their dates may be in other months; use the arrows above to see them.</div>}
              {rows.length > 1 && (
                <Filters<string> label="Category" value={rows.some((r) => r.id === category) ? category : "all"} onChange={setCategory}
                  options={[{ value: "all", label: `All (${list.length})` }, ...rows.map((r) => ({ value: r.id, label: `${r.name} (${list.filter((e) => (e.categoryId || "") === r.id).length})` }))]} />
              )}
              {shown.length === 0 ? (
                <div className="card empty"><p>No expenses in {periodLabel(period)} yet. Add a pin order, a pack of supplies, or any other cost.</p></div>
              ) : (
                <div className="card table-card">
                  <table className="table">
                    <thead><tr><th>Date</th><th>What</th><th>Category</th><th>Detail</th><th className="right">Amount</th><th className="narrow" /></tr></thead>
                    <tbody>
                      {shown.map((e) => (
                        <tr key={e.id} className={isOwner && !e.auto ? "clickable" : undefined} onClick={isOwner && !e.auto ? () => setEditing(e) : undefined}>
                          <td data-label="Date">{shortDate(parseDay(e.date))}</td>
                          <td data-label="What" className="primary">{e.description || "Expense"}{e.vendor && <span className="row-sub"> · {e.vendor}</span>}</td>
                          <td data-label="Category">{catName(e.categoryId)}</td>
                          <td data-label="Detail" className="muted small"><Detail entry={e} currency={business.currency} /></td>
                          <td data-label="Amount" className="right num">{exact(e.amount)}</td>
                          <td className="narrow right">
                            {e.auto ? <span className="muted" title="Kept in step with an order automatically"><Lock size={14} aria-label="Automatic entry" /></span>
                              : isOwner && <button className="btn btn-sm" onClick={(ev) => { ev.stopPropagation(); setEditing(e); }}>Edit</button>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot><tr className="total"><td colSpan={4}>Total{category !== "all" ? ` for ${catName(category)}` : ""}</td><td className="right num">{exact(shown.reduce((n, e) => n + e.amount, 0))}</td><td /></tr></tfoot>
                  </table>
                </div>
              )}
            </>
          );
        }}
      </PageData>

      <PinCosts />
      {importing && <ImportDialog categories={cats} onClose={() => setImporting(false)} onDone={(msg) => { setImporting(false); setImported(msg); }} />}

      {editing && (
        <ExpenseDialog entry={editing === "new" ? undefined : editing} categories={categories} vendors={vendors}
          defaultMonth={period.kind === "month" ? period.key : undefined} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

/** The line under an expense: what a pin order or a pack works out to. */
function Detail({ entry: e, currency }: { entry: WithId<Transaction>; currency: string }) {
  const fmt = (n: number) => money(Math.round(n), currency);
  if (e.pinOrder) {
    const costs = pinLineCosts(e.pinOrder);
    const pins = costs.reduce((n, c) => n + c.quantity, 0);
    return <>{pins} pins · {costs.length === 1 ? `${fmt(costs[0].perPin)} per pin` : `${costs.length} designs`}</>;
  }
  if (e.supply) {
    const each = costPerUnit(e.amount, e.supply);
    return <>{e.supply.units} {e.supply.unitName ? `${e.supply.unitName}s` : "units"} · {money(Math.round(each * 100) / 100, currency)} each</>;
  }
  return <span>–</span>;
}

/**
 * What each pin costs, from its pin orders (all time, not just this period):
 * its one manufacturer, what it costs to make (with its share of the shipping
 * from the manufacturer), what packing and posting it to a customer costs, and
 * what it earns at its price. The planner's "What each design earns".
 */
function PinCosts() {
  const { businessId, business, role } = useBusiness();
  const orders = usePinOrders(businessId);
  const catalog = useCatalog(businessId);
  const fmt = (n: number) => money(Math.round(n), business.currency);
  const packing = business.costs?.packingPerPin;
  const product = (r: PinCostRow) => (catalog.status === "ready" && r.productId ? catalog.data.rows.find((row) => row.product.id === r.productId) : undefined);
  if (orders.status !== "ready" || orders.data.length === 0) {
    return (
      <div className="card">
        <h2>What each pin costs</h2>
        <p className="muted">{orders.status === "loading" ? "Loading…" : "Add a pin order to see each pin's manufacturer, cost per pin and margin here."}</p>
      </div>
    );
  }
  const rows = pinCostRows(orders.data);
  return (
    <div className="card table-card pin-costs">
      <h2>What each pin costs</h2>
      <p className="muted small">
        From every pin order, all time. <strong>Made</strong> is the latest order's price per pin with its share of the shipping, customs and tax
        from the manufacturer; setup is paid once, so it's left out. <strong>Packing and postage</strong> is what sending one pin to a customer costs.
      </p>
      <PackingSetting value={packing} canEdit={hasRole(role, "owner")} />
      <table className="table">
        <thead><tr><th>Pin</th><th>Manufacturer</th><th className="right">Ordered</th><th className="right">Setup paid</th><th className="right">Made</th><th className="right">Packing and postage</th><th className="right">Price</th><th className="right">Profit per pin</th><th className="right">Margin</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const p = product(r);
            const price = p?.variant.price;
            const sendOut = packing ?? 0;
            const profit = price !== undefined ? price - r.perPin - sendOut : undefined;
            const margin = price ? profit! / price : undefined;
            return (
              <tr key={r.productId ?? r.name}>
                <td data-label="Pin" className="pin-name">{p ? <Link to={`/inventory/${p.product.id}`}>{p.product.name}</Link> : r.name}</td>
                <td data-label="Manufacturer">{r.manufacturer}</td>
                <td data-label="Ordered" className="right num">{r.ordered}</td>
                <td data-label="Setup paid" className="right num">{fmt(r.setup)}</td>
                <td data-label="Made" className="right num">{fmt(r.perPin)}</td>
                <td data-label="Packing and postage" className="right num">{packing !== undefined ? fmt(packing) : <span className="muted">–</span>}</td>
                <td data-label="Price" className="right num">{price !== undefined ? fmt(price) : <span className="muted">–</span>}</td>
                <td data-label="Profit per pin" className="right num">{profit !== undefined ? fmt(profit) : <span className="muted">–</span>}</td>
                <td data-label="Margin" className="right num">
                  {margin !== undefined ? <span className={`margin ${margin < 0.4 ? "low" : margin < 0.6 ? "mid" : "high"}`}>{(margin * 100).toFixed(0)}%</span> : <span className="muted">–</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.some((r) => !r.productId) && <p className="muted small">Pins with no price aren't linked to Inventory yet. Edit their pin order and choose the pin to link them.</p>}
    </div>
  );
}

/** The one number the books can't work out: what packing and posting each pin sold costs. Owners set it. */
export function PackingSetting({ value, canEdit }: { value: number | undefined; canEdit: boolean }) {
  const user = useUser();
  const { businessId, business } = useBusiness();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value !== undefined ? moneyInput(value) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parsed = text.trim() === "" ? null : parseMoney(text);
  async function save() {
    if (text.trim() !== "" && parsed === null) { setError("Type an amount, like 1.08"); return; }
    setBusy(true); setError(null);
    try { await setPackingPerPin(businessId, user.uid, parsed); setEditing(false); }
    catch (e) { setError(explain(e, "Couldn't save that. Try again.")); }
    finally { setBusy(false); }
  }
  if (!editing) {
    return (
      <p className="packing-setting">
        {value !== undefined
          ? <>Packing and postage: <strong className="num">{money(value, business.currency)}</strong> per pin sold</>
          : <span className="muted">Packing and postage per pin sold isn't set yet, so profit leaves out sending pins to customers.</span>}
        {canEdit && <button type="button" className="linklike" onClick={() => { setText(value !== undefined ? moneyInput(value) : ""); setEditing(true); }}>{value !== undefined ? "Change" : "Set it"}</button>}
      </p>
    );
  }
  return (
    <form className="packing-setting" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label>Packing and postage per pin sold
        <input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} placeholder="1.08" autoFocus disabled={busy} />
      </label>
      <button className="btn btn-small btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
      <button type="button" className="linklike" onClick={() => setEditing(false)} disabled={busy}>Cancel</button>
      <span className="muted small">Backing card, bag, box or mailer, filler, label and cards, plus the postage you pay. Your planner worked it out at $1.08.</span>
      {error && <span className="form-error small" role="alert">{error}</span>}
    </form>
  );
}
