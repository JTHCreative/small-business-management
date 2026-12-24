import { useMemo } from "react";
import { Link } from "react-router-dom";
import { localDay, UNCATEGORISED } from "@sbm/schema";
import { useBusiness } from "../business/BusinessProvider";
import { pinCostRows, useExpenses, usePinOrders } from "../data/expenses";
import { targetFor, useGoals } from "../data/goals";
import { useCatalog, useGroups } from "../data/inventory";
import { periodLabel, periodRange, useAllTimeTotals, usePeriodStats } from "../data/money";
import { useOrders } from "../data/orders";
import { averagePacking, packingGroupOf, usePackingGroups } from "../data/packing";
import {
  averageMade, feeRate, itemsSold, locationTag, planProduct, planRows, productTypeOf, PRODUCT_TYPES, runningCosts, soldOfType, type ProductType,
} from "../data/planning";
import { money, toDate } from "../lib/format";
import { useSessionState } from "../lib/useSessionState";
import { Filters, PageData } from "../ui/bits";
import { InfoTip } from "../ui/InfoTip";
import { CostBar } from "./CostBar";
import { GoalsCard } from "./GoalsCard";
import { PackingCard } from "./PackingCard";
import { categoryName, useMoney } from "./MoneyPage";

/** The share of each sale to aim for until the business sets that goal. */
const USUAL_MARGIN = 60;

/** What to do for products of each type with no cost to go on. */
const NO_COST: Record<ProductType, string> = {
  pins: "Add its pin order on the Expenses tab, or type its cost in Inventory.",
  boards: "Add a Pin boards expense, or type its cost in Inventory.",
  stickers: "Add a Sticker production expense, or type its cost in Inventory.",
};

/**
 * Planning: what each product in Inventory should sell for. Its full cost
 * (making it, packing and postage, and a share of the period's running costs),
 * beside today's price and the price that would leave the profit asked for.
 * Everything is live, and nothing here changes a price.
 */
export function PlanningPage() {
  const { businessId, business, role } = useBusiness();
  const { period, categories } = useMoney();
  const stats = usePeriodStats(businessId, period);
  const allTime = useAllTimeTotals(businessId);
  const expenses = useExpenses(businessId, period);
  const pinOrders = usePinOrders(businessId);
  const catalog = useCatalog(businessId);
  const tags = useGroups(businessId);
  const orders = useOrders(businessId, {}, 5000);
  const [type, setType] = useSessionState<ProductType>(`sbm.money.plan.type.${businessId}`, "pins");
  const [tag, setTag] = useSessionState(`sbm.money.plan.tag.${businessId}`, "all");
  const [withRunning, setWithRunning] = useSessionState(`sbm.money.plan.running.${businessId}`, true);
  const goals = useGoals(businessId);
  const packing = usePackingGroups(businessId);

  const { from, to } = periodRange(period);
  const all = useMemo(() => {
    const failed = [stats, allTime, pinOrders, catalog, tags, orders, goals, packing].find((s) => s.status === "error");
    if (failed?.status === "error") return failed;
    if (stats.status !== "ready" || allTime.status !== "ready" || pinOrders.status !== "ready" || catalog.status !== "ready" || tags.status !== "ready" || orders.status !== "ready" || goals.status !== "ready" || packing.status !== "ready") {
      return { status: "loading" } as const;
    }
    const spent = allTime.data.expensesByCategory;
    const tagNames = new Map(tags.data.map((t) => [t.id, t.name]));
    const items = catalog.data.rows;
    const typeOfVariant = new Map(items.map((r) => [r.variant.id, productTypeOf(r.product, tagNames)]));
    const pins = pinCostRows(pinOrders.data);
    const rowsOf = (t: ProductType) => planRows(items, t, tagNames, pins, averageMade(t, spent, soldOfType(orders.data, t, typeOfVariant),
      items.filter((r) => typeOfVariant.get(r.variant.id) === t).reduce((n, r) => n + r.onHand, 0)), catalog.data.locations);
    const groupOfVariant = new Map(items.map((r) => [r.variant.id, packingGroupOf(r.product, typeOfVariant.get(r.variant.id), packing.data)]));
    const members = new Map<string, Set<string>>();
    for (const r of items) {
      const group = r.product.status !== "archived" && groupOfVariant.get(r.variant.id);
      if (group) members.set(group.id, (members.get(group.id) ?? new Set()).add(r.product.id));
    }
    const counts = new Map([...members].map(([id, products]) => [id, products.size]));
    const inPeriod = orders.data.filter((o) => {
      const placed = toDate(o.placedAt);
      const day = placed && localDay(placed, business.timezone);
      return day && day >= from && day <= to;
    });
    return {
      status: "ready",
      data: {
        totals: stats.data.totals,
        sold: itemsSold(inPeriod),
        packing: { groups: packing.data, average: averagePacking(spent, orders.data, groupOfVariant, packing.data), groupOfVariant, counts },
        tags: tags.data,
        rows: { pins: rowsOf("pins"), boards: rowsOf("boards"), stickers: rowsOf("stickers") } satisfies Record<ProductType, unknown>,
        locations: catalog.data.locations.map(locationTag),
        goals: goals.data,
        orders: orders.data,
        unlinkedPins: pins.filter((p) => !p.productId).length,
      },
    } as const;
  }, [stats, allTime, pinOrders, catalog, tags, orders, goals, packing, from, to, business.timezone]);

  const fmt = (n: number) => money(Math.round(n), business.currency);
  const label = periodLabel(period);

  return (
    <PageData state={all}>
      {({ totals, sold, packing: packs, tags: allTags, rows: byType, unlinkedPins, goals: allGoals, orders: allOrders, locations }) => {
        const packingOf = (variantId: string) => {
          const group = packs.groupOfVariant.get(variantId);
          return group && (group.amount ?? packs.average);
        };
        const ofType = byType[type];
        // Every location named for a platform and every tag on this type's products, locations first.
        const tagList = [...new Map([...locations.filter((l) => l.channel), ...ofType.flatMap((r) => r.tags)].map((t) => [t.name, t])).values()]
          .sort((a, b) => Number(!a.place) - Number(!b.place) || Number(!a.channel) - Number(!b.channel) || a.name.localeCompare(b.name));
        const picked = tagList.find((t) => t.name === tag);
        const rows = picked ? ofType.filter((r) => r.tags.some((t) => t.name === picked.name)) : ofType;
        const running = runningCosts(totals.expensesByCategory);
        const runningTotal = running.reduce((n, r) => n + r.amount, 0);
        const itemsGoal = targetFor(allGoals, "itemsSold", period.kind);
        const items = itemsGoal ?? sold;
        const marginGoal = targetFor(allGoals, "margin", period.kind);
        // One platform's own fees when looking at just that platform.
        const platformFee = picked?.channel ? feeRate(allOrders, picked.channel) : undefined;
        const fee = platformFee ?? feeRate(allOrders) ?? 0;
        const typeLabel = PRODUCT_TYPES.find((t) => t.value === type)!.label.toLowerCase();
        const plan = { running: withRunning ? runningTotal : 0, items, feeRate: fee, margin: (marginGoal ?? USUAL_MARGIN) / 100 };
        const noRoom = plan.margin + fee >= 1;

        return (
          <>
            <div className="split">
              <GoalsCard goals={allGoals} period={period} totals={totals} itemsSold={sold} />
              <PackingCard groups={packs.groups} average={packs.average} counts={packs.counts} tags={allTags} />
              <div className="card">
                <h2>Running costs to cover</h2>
                {running.length === 0 ? <p className="muted">No running costs in {label}.</p> : (
                  <table className="bars">
                    <thead className="sr-only"><tr><th>Category</th><th>Share of largest</th><th>Spent</th></tr></thead>
                    <tbody>
                      {running.map((r) => (
                        <CostBar key={r.id} name={(r.id !== UNCATEGORISED && categoryName(categories, r.id)) || "Uncategorised"} amount={r.amount} share={r.amount / running[0].amount} format={fmt}
                          expenses={expenses.status === "ready" ? { status: "ready", data: expenses.data.filter((e) => (e.categoryId || UNCATEGORISED) === r.id) } : expenses} />
                      ))}
                    </tbody>
                  </table>
                )}
                {runningTotal > 0 && (
                  <p>{items > 0
                    ? <><strong className="num">{fmt(runningTotal)}</strong> across {items} {items === 1 ? "item" : "items"} {itemsGoal ? "(your goal)" : "sold"} is <strong className="num">{fmt(runningTotal / items)}</strong> each.</>
                    : <>Nothing sold yet in {label}. Add an items sold goal, so {fmt(runningTotal)} can be shared across it. It's left out for now.</>}</p>
                )}
                <p className="widget-foot">What pins, pin boards and stickers cost to make, and packing and postage, are counted product by product below.</p>
              </div>
            </div>

            <div className="page-head ledger-head">
              <div className="title-tip">
                <h2>Price per product</h2>
                <InfoTip label="How these prices are worked out">
                  <strong>Break-even</strong> is the lowest price that covers {withRunning ? "everything" : "everything except running costs"}, fees included. <strong>Suggested</strong> also leaves the profit
                  in your goal, rounded up to the next {fmt(50)}. Nothing here changes your prices.
                  <br /><br />
                  Worked out with <strong>{Math.round(plan.margin * 100)}%</strong> profit from each sale{marginGoal === undefined && " (a starting figure, until you set that goal)"} and{" "}
                  <strong>{(fee * 100).toFixed(1)}%</strong> {platformFee !== undefined ? `${picked!.name} fees` : "platform fees on average"}. Packing and postage comes from each product's group above, unless you typed one for it on the Expenses tab.
                </InfoTip>
              </div>
            </div>
            <Filters<ProductType> label="Product type" value={type} onChange={setType}
              options={PRODUCT_TYPES.map((t) => ({ value: t.value, label: `${t.label} (${byType[t.value].length})` }))} />
            {ofType.length > 0 && tagList.length > 0 && (
              <Filters<string> label="Location or tag" value={picked?.name ?? "all"} onChange={setTag}
                options={[{ value: "all", label: "All tags" }, ...tagList.map((t) => ({ value: t.name, label: `${t.name} (${ofType.filter((r) => r.tags.some((x) => x.name === t.name)).length})` }))]} />
            )}
            {rows.length > 0 && (
              <label className="switch-row">
                <input type="checkbox" role="switch" checked={withRunning} onChange={(e) => setWithRunning(e.target.checked)} />
                <span className="switch" aria-hidden />
                <span>Include running costs <small className="muted">{withRunning ? "Turn off to see what you make once they're paid off" : "Off: showing what you make once they're paid off"}</small></span>
              </label>
            )}
            {rows.length === 0 && picked && ofType.length > 0 ? (
              <div className="card empty"><p>No {typeLabel} are kept at {picked.name}. Change a product's location in Inventory and it will show here.</p></div>
            ) : rows.length === 0 ? (
              <div className="card empty"><p>No {typeLabel} in Inventory yet. A product shows here when its tag, category or name says it's one.</p></div>
            ) : (
              <div className="card table-card pin-costs">
                {noRoom && <p className="form-error small" role="alert">Profit and fees together must stay under 100% for there to be a price to suggest.</p>}
                <table className="table plan-table">
                  <thead><tr>
                    <th>Product</th><th className="right">Made</th>{type === "pins" && <th className="right">Setup share</th>}<th className="right">Packing and postage</th>{withRunning && <th className="right">Running costs</th>}
                    <th className="right">Full cost</th><th className="right">Break-even</th><th className="right">Price now</th><th className="right">Profit now</th><th className="right">Suggested</th>
                  </tr></thead>
                  <tbody>
                    {rows.map((r) => {
                      const packing = packingOf(r.variantId);
                      const p = r.make && planProduct(r.make, r.price, { ...plan, packing: packing ?? 0 });
                      const dash = <span className="muted">–</span>;
                      return (
                        <tr key={r.key}>
                          <td data-label="Product" className="pin-name"><Link to={`/inventory/${r.productId}`}>{r.name}</Link>{r.tags.length > 0 && <span className="plan-tags">{r.tags.map((t) => <span key={t.name} className="tag">{t.name}</span>)}</span>}</td>
                          <td data-label="Made" className="right num">{r.make ? <span>{fmt(r.make.made)}{r.make.from === "average" && <span className="muted small"> avg</span>}</span> : <span className="muted small" title={NO_COST[type]}>No cost yet</span>}</td>
                          {type === "pins" && <td data-label="Setup share" className="right num">{r.make?.setup ? fmt(r.make.setup) : dash}</td>}
                          <td data-label="Packing and postage" className="right num">{packing !== undefined ? fmt(packing) : dash}</td>
                          {withRunning && <td data-label="Running costs" className="right num">{plan.items > 0 || runningTotal === 0 ? fmt(plan.items > 0 ? runningTotal / plan.items : 0) : dash}</td>}
                          <td data-label="Full cost" className="right num">{p ? <strong>{fmt(p.cost)}</strong> : dash}</td>
                          <td data-label="Break-even" className="right num">{p?.breakEven !== undefined ? fmt(p.breakEven) : dash}</td>
                          <td data-label="Price now" className="right num">{fmt(r.price)}</td>
                          <td data-label="Profit now" className="right num">
                            {!p ? dash : <span>{fmt(p.profit)}{p.margin !== undefined && <> <span className={`margin ${p.margin >= plan.margin ? "high" : p.margin > 0 ? "mid" : "low"}`}>{(p.margin * 100).toFixed(0)}%</span></>}</span>}
                          </td>
                          <td data-label="Suggested" className="right num">{p?.suggested !== undefined ? <strong>{fmt(p.suggested)}</strong> : dash}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="muted small">
                  {type === "pins"
                    ? "Made and setup come from each pin's orders, with setup (molds, back stamps, screen printing) shared across every pin of that design ordered. A pin with no order uses its cost in Inventory."
                    : `Made is the cost typed in Inventory. Without one, it's an average (avg): everything spent on ${type === "boards" ? "pin boards" : "sticker production"} over all those sold or in stock.`}
                  {rows.some((r) => !r.make) && ` For a product with no cost yet: ${NO_COST[type].charAt(0).toLowerCase()}${NO_COST[type].slice(1)}`}
                  {type === "pins" && unlinkedPins > 0 && ` ${unlinkedPins === 1 ? "One pin on your pin orders isn't" : `${unlinkedPins} pins on your pin orders aren't`} linked to Inventory, so its cost isn't used here. Edit the pin order to link it.`}
                </p>
              </div>
            )}
          </>
        );
      }}
    </PageData>
  );
}
