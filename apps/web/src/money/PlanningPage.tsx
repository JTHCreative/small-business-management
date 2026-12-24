import { useMemo } from "react";
import { Link } from "react-router-dom";
import { UNCATEGORISED } from "@sbm/schema";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import { pinCostRows, usePinOrders } from "../data/expenses";
import { useCatalog } from "../data/inventory";
import { periodLabel, periodRange, usePeriodStats } from "../data/money";
import { useOrders } from "../data/orders";
import { itemsSold, parsePercent, planPin, planRows, runningCosts } from "../data/planning";
import { money, parseDay } from "../lib/format";
import { parseCount } from "../lib/money";
import { useSessionState } from "../lib/useSessionState";
import { Field, PageData } from "../ui/bits";
import { PackingSetting } from "./ExpensesPage";
import { categoryName, useMoney } from "./MoneyPage";

/** Blank means "use what the books say". */
type Typed = { margin: string; items: string; fee: string };

/**
 * Planning: what each pin should sell for. Its full cost (making it, a share of
 * its setup, packing and postage, and a share of the period's running costs),
 * beside today's price and the price that would leave the profit asked for.
 * Nothing here changes a price.
 */
export function PlanningPage() {
  const { businessId, business, role } = useBusiness();
  const { period, categories } = useMoney();
  const stats = usePeriodStats(businessId, period);
  const pinOrders = usePinOrders(businessId);
  const catalog = useCatalog(businessId);
  const range = periodRange(period);
  const [from, to] = useMemo(() => {
    const end = parseDay(range.to);
    end.setHours(23, 59, 59, 999);
    return [parseDay(range.from), end];
  }, [range.from, range.to]);
  const orders = useOrders(businessId, { from, to }, 5000);
  // What was typed belongs to the period it was typed for; the target margin carries across.
  const [typed, setTyped] = useSessionState<Record<string, Omit<Typed, "margin">>>(`sbm.money.plan.${businessId}`, {});
  const [margin, setMargin] = useSessionState(`sbm.money.plan.margin.${businessId}`, "60");
  const mine = typed[period.key] ?? { items: "", fee: "" };
  const set = (change: Partial<Omit<Typed, "margin">>) => setTyped((t) => ({ ...t, [period.key]: { ...mine, ...change } }));

  const all = useMemo(() => {
    const failed = [stats, pinOrders, catalog, orders].find((s) => s.status === "error");
    if (failed?.status === "error") return failed;
    if (stats.status !== "ready" || pinOrders.status !== "ready" || catalog.status !== "ready" || orders.status !== "ready") return { status: "loading" } as const;
    return {
      status: "ready",
      data: { totals: stats.data.totals, sold: itemsSold(orders.data), rows: planRows(pinCostRows(pinOrders.data), catalog.data.rows) },
    } as const;
  }, [stats, pinOrders, catalog, orders]);

  const fmt = (n: number) => money(Math.round(n), business.currency);
  const label = periodLabel(period);

  return (
    <PageData state={all}>
      {({ totals, sold, rows }) => {
        const running = runningCosts(totals.expensesByCategory);
        const runningTotal = running.reduce((n, r) => n + r.amount, 0);
        const bookFee = totals.revenue > 0 ? Math.min(totals.fees / totals.revenue, 0.99) : 0;

        const marginValue = parsePercent(margin);
        const itemsValue = mine.items.trim() === "" ? sold : parseCount(mine.items);
        const feeValue = mine.fee.trim() === "" ? bookFee : parsePercent(mine.fee);
        const ready = marginValue !== null && itemsValue !== null && feeValue !== null;
        const packing = business.costs?.packingPerPin;
        const noRoom = ready && marginValue + feeValue >= 1;
        const plan = { packing: packing ?? 0, running: runningTotal, items: itemsValue ?? 0, feeRate: feeValue ?? 0, margin: marginValue ?? 0 };

        return (
          <>
            <div className="split">
              <div className="card">
                <h2>Your plan</h2>
                <div className="form-grid three">
                  <Field label="Profit to keep (%)" error={marginValue === null ? "Type a percentage below 100" : null}
                    hint="Out of each sale, after every cost">
                    <input inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} />
                  </Field>
                  <Field label="Items sold" error={itemsValue === null ? "Type a whole number" : null}
                    hint={`${sold} sold in ${label}. Type your own to try a guess.`}>
                    <input inputMode="numeric" value={mine.items} placeholder={String(sold)} onChange={(e) => set({ items: e.target.value })} />
                  </Field>
                  <Field label="Platform fees (%)" error={feeValue === null ? "Type a percentage below 100" : null}
                    hint={totals.revenue > 0 ? `${(bookFee * 100).toFixed(1)}% of sales in ${label}` : `No sales in ${label}, so type what you expect`}>
                    <input inputMode="decimal" value={mine.fee} placeholder={(bookFee * 100).toFixed(1)} onChange={(e) => set({ fee: e.target.value })} />
                  </Field>
                </div>
                <PackingSetting value={packing} canEdit={hasRole(role, "owner")} />
              </div>
              <div className="card">
                <h2>Running costs to cover</h2>
                {running.length === 0 ? <p className="muted">No running costs in {label}.</p> : (
                  <table className="bars">
                    <thead className="sr-only"><tr><th>Category</th><th>Share of largest</th><th>Spent</th></tr></thead>
                    <tbody>
                      {running.map((r) => (
                        <tr key={r.id}>
                          <th scope="row">{(r.id !== UNCATEGORISED && categoryName(categories, r.id)) || "Uncategorised"}</th>
                          <td className="bar-cell"><span className="bar" style={{ width: `${Math.max((r.amount / running[0].amount) * 100, 1)}%` }} /></td>
                          <td className="num">{fmt(r.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {runningTotal > 0 && itemsValue !== null && (
                  <p>{itemsValue > 0
                    ? <><strong className="num">{fmt(runningTotal)}</strong> across {itemsValue} {itemsValue === 1 ? "item" : "items"} is <strong className="num">{fmt(runningTotal / itemsValue)}</strong> each.</>
                    : <>Type how many items you expect to sell, so {fmt(runningTotal)} can be shared across them. It's left out for now.</>}</p>
                )}
                <p className="widget-foot">Pin orders, packing and postage are counted pin by pin below. Stickers and pin boards are left out: they're the cost of other products.</p>
              </div>
            </div>

            {rows.length === 0 ? (
              <div className="card empty"><p>Add a pin order on the Expenses tab to plan a price for each pin.</p></div>
            ) : (
              <div className="card table-card pin-costs">
                <h2>Price per pin</h2>
                <p className="muted small">
                  <strong>Break-even</strong> is the lowest price that covers everything, fees included. <strong>Suggested</strong> also leaves the profit
                  you asked for, rounded up to the next {fmt(50)}. Nothing here changes your prices.
                </p>
                {noRoom && <p className="form-error small" role="alert">Profit and fees together must stay under 100% for there to be a price to suggest.</p>}
                {!ready ? <p className="muted">Fix the number marked above to see prices.</p> : (
                  <table className="table plan-table">
                    <thead><tr>
                      <th>Pin</th><th className="right">Made</th><th className="right">Setup share</th><th className="right">Packing and postage</th><th className="right">Running costs</th>
                      <th className="right">Full cost</th><th className="right">Break-even</th><th className="right">Price now</th><th className="right">Profit now</th><th className="right">Suggested</th>
                    </tr></thead>
                    <tbody>
                      {rows.map((r) => {
                        const p = planPin(r.pin, r.price, plan);
                        const dash = <span className="muted">–</span>;
                        return (
                          <tr key={r.key}>
                            <td data-label="Pin" className="pin-name">{r.productId ? <Link to={`/inventory/${r.productId}`}>{r.name}</Link> : r.name}</td>
                            <td data-label="Made" className="right num">{fmt(p.made)}</td>
                            <td data-label="Setup share" className="right num">{fmt(p.setup)}</td>
                            <td data-label="Packing and postage" className="right num">{packing !== undefined ? fmt(p.packing) : dash}</td>
                            <td data-label="Running costs" className="right num">{plan.items > 0 || runningTotal === 0 ? fmt(p.running) : dash}</td>
                            <td data-label="Full cost" className="right num"><strong>{fmt(p.cost)}</strong></td>
                            <td data-label="Break-even" className="right num">{p.breakEven !== undefined ? fmt(p.breakEven) : dash}</td>
                            <td data-label="Price now" className="right num">{r.price !== undefined ? fmt(r.price) : dash}</td>
                            <td data-label="Profit now" className="right num">
                              {p.profit === undefined ? dash : <span>{fmt(p.profit)}{p.margin !== undefined && <> <span className={`margin ${p.margin >= plan.margin ? "high" : p.margin > 0 ? "mid" : "low"}`}>{(p.margin * 100).toFixed(0)}%</span></>}</span>}
                            </td>
                            <td data-label="Suggested" className="right num">{p.suggested !== undefined ? <strong>{fmt(p.suggested)}</strong> : dash}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
                <p className="muted small">
                  Setup (molds, back stamps, screen printing) is shared across every pin of that design ordered so far.
                  {rows.some((r) => r.price === undefined) && " Pins with no price aren't linked to Inventory yet. Edit their pin order and choose the pin to link them."}
                </p>
              </div>
            )}
          </>
        );
      }}
    </PageData>
  );
}
