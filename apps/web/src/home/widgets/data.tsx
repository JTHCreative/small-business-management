import { AlertTriangle, CircleAlert } from "lucide-react";
import { collection, collectionGroup, doc, getDocs, limit, orderBy, query, where } from "firebase/firestore";
import { kept as keptOf } from "@sbm/schema";
import { InfoTip } from "../../ui/InfoTip";
import { useLiveDoc } from "../../data/useLive";
import type { Deliverable, LegalDoc, Order, SocialPost, Stat, StockLevel } from "@sbm/schema";
import { db } from "../../lib/firebase";
import { useBusiness } from "../../business/BusinessProvider";
import { useAsync } from "../../lib/useAsync";
import { daysUntil, money, monthKey, parseDay, relativeDay, shortDate, shortDateTime, titleCase, toDate } from "../../lib/format";
import { Row, Rows, Tag, WidgetData } from "./parts";

type WithId<T> = T & { id: string };
const col = (b: string, name: string) => collection(db, "businesses", b, name);
async function list<T>(q: Parameters<typeof getDocs>[0]): Promise<WithId<T>[]> {
  return (await getDocs(q)).docs.map((d) => ({ id: d.id, ...(d.data() as T) }));
}

export function OrdersToShip() {
  const { businessId, business } = useBusiness();
  const state = useAsync(
    // Merged copies and hidden orders are left out, so a few extra are read.
    async () => (await list<Order>(query(col(businessId, "orders"), where("status", "==", "paid"), orderBy("placedAt", "desc"), limit(24))))
      .filter((o) => !o.hidden && !o.mergedInto).slice(0, 8),
    [businessId],
  );
  return (
    <WidgetData state={state} empty="Nothing waiting to ship.">
      {(orders) => (
        <Rows>
          {orders.map((o) => (
            <Row key={o.id} title={o.customerName || "Walk-up sale"} sub={<><Tag>{titleCase(o.channel)}</Tag> {shortDate(toDate(o.placedAt))}</>}
              value={money(o.total, o.currency || business.currency)} />
          ))}
        </Rows>
      )}
    </WidgetData>
  );
}

function useMonthStat() {
  const { businessId } = useBusiness();
  const key = monthKey();
  // Live, so a sale recorded a moment ago shows up without a reload.
  const state = useLiveDoc<Stat>(() => doc(db, "businesses", businessId, "stats", `month_${key}`), [businessId, key]);
  return { state, label: parseDay(`${key}-01`).toLocaleDateString(undefined, { month: "long" }) };
}

export function CashSnapshot() {
  const { state, label } = useMonthStat();
  return (
    <WidgetData state={state} isEmpty={(s) => s === null} empty={`No sales recorded for ${label} yet.`}>
      {(s) => {
        const stat = s!;
        const kept = keptOf({ ...stat, refunds: stat.refunds ?? 0 });
        const fmt = (n: number) => money(n, stat.currency, { whole: true });
        return (
          <>
            <dl className="tiles">
              <div className="tile tile-hero">
                <dt className="tile-label-tip">Profit in {label}
                  <InfoTip label="What profit means here"><span>Profit = sales minus refunds, fees and expenses, month to date.</span></InfoTip>
                </dt>
                <dd className="num">{fmt(kept)}</dd>
              </div>
              <div className="tile"><dt>Sales</dt><dd className="num">{fmt(stat.revenue)}</dd></div>
              <div className="tile"><dt>Fees</dt><dd className="num">{fmt(stat.fees)}</dd></div>
              <div className="tile"><dt>Expenses</dt><dd className="num">{fmt(stat.expenses)}</dd></div>
            </dl>
          </>
        );
      }}
    </WidgetData>
  );
}

export function SalesByChannel() {
  const { state, label } = useMonthStat();
  return (
    <WidgetData state={state} isEmpty={(s) => s === null || Object.keys(s.byChannel).length === 0} empty={`No sales recorded for ${label} yet.`}>
      {(s) => {
        const stat = s!;
        const rows = Object.entries(stat.byChannel).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.revenue - a.revenue);
        const max = Math.max(...rows.map((r) => r.revenue), 1);
        return (
          // One measure, one series: a single colour, with each bar labelled by
          // name and value so nothing depends on colour or hover.
          <table className="bars">
            <caption className="sr-only">Sales by channel, {label} to date</caption>
            <thead className="sr-only"><tr><th>Channel</th><th>Share of top channel</th><th>Sales</th><th>Orders</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name} title={`${titleCase(r.name)}: ${money(r.revenue, stat.currency)} from ${r.orderCount} orders`}>
                  <th scope="row">{titleCase(r.name)}</th>
                  <td className="bar-cell"><span className="bar" style={{ width: `${Math.max((r.revenue / max) * 100, 1)}%` }} /></td>
                  <td className="num">{money(r.revenue, stat.currency, { whole: true })}</td>
                  <td className="row-sub num">{r.orderCount} {r.orderCount === 1 ? "order" : "orders"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        );
      }}
    </WidgetData>
  );
}

export function LowStock() {
  const { businessId } = useBusiness();
  const state = useAsync(async () => {
    const [levels, products] = await Promise.all([
      list<StockLevel>(col(businessId, "stockLevels")),
      getDocs(col(businessId, "products")),
    ]);
    const names = new Map(products.docs.map((d) => [d.id, String(d.get("name"))]));
    return levels
      .filter((l) => !l.deletedAt && l.quantity <= (l.reorderPoint ?? 0))
      .sort((a, b) => a.quantity - b.quantity)
      .map((l) => ({ id: l.id, name: names.get(l.productId ?? "") ?? l.variantId, quantity: l.quantity }));
  }, [businessId]);
  return (
    <WidgetData state={state} empty="Everything is above its reorder point.">
      {(items) => (
        <Rows>
          {items.map((i) => (
            <Row key={i.id} title={i.name}
              value={i.quantity <= 0
                ? <span className="status status-critical"><CircleAlert size={14} aria-hidden /> Out of stock</span>
                : <span className="status status-warning"><AlertTriangle size={14} aria-hidden /> {i.quantity} left</span>} />
          ))}
        </Rows>
      )}
    </WidgetData>
  );
}

export function UpcomingPosts() {
  const { businessId } = useBusiness();
  const state = useAsync(
    () => list<SocialPost>(query(col(businessId, "socialPosts"), where("status", "==", "scheduled"), orderBy("scheduledFor", "asc"), limit(6))),
    [businessId],
  );
  return (
    <WidgetData state={state} empty="No posts scheduled.">
      {(posts) => (
        <Rows>
          {posts.map((p) => (
            <Row key={p.id} title={p.caption || "Untitled post"} sub={<><Tag>{titleCase(p.platform)}</Tag> {shortDateTime(toDate(p.scheduledFor))}</>} />
          ))}
        </Rows>
      )}
    </WidgetData>
  );
}

function Due({ day }: { day: string }) {
  const n = daysUntil(day);
  if (n < 0) return <span className="status status-critical"><CircleAlert size={14} aria-hidden /> Overdue</span>;
  return <>{shortDate(parseDay(day))}</>;
}

export function PartnerDeadlines() {
  const { businessId } = useBusiness();
  // Collection group query: the security rules require the businessId filter.
  const state = useAsync(
    () => list<Deliverable>(query(collectionGroup(db, "deliverables"), where("businessId", "==", businessId),
      where("done", "==", false), orderBy("dueOn", "asc"), limit(6))),
    [businessId],
  );
  return (
    <WidgetData state={state} empty="No open deliverables.">
      {(items) => (
        <Rows>
          {items.map((d) => (
            <Row key={d.id} title={d.title} sub={d.owedBy === "us" ? "You owe this" : "Partner owes this"}
              value={<Due day={d.dueOn} />} valueSub={relativeDay(d.dueOn)} />
          ))}
        </Rows>
      )}
    </WidgetData>
  );
}

export function LegalRenewals() {
  const { businessId } = useBusiness();
  const state = useAsync(async () => {
    const docs = await list<LegalDoc>(query(col(businessId, "legalDocs"), orderBy("expiresOn", "asc"), limit(6)));
    return docs.filter((d) => !d.deletedAt && d.expiresOn);
  }, [businessId]);
  return (
    <WidgetData state={state} empty="No documents with an expiry date.">
      {(docs) => (
        <Rows>
          {docs.map((d) => (
            <Row key={d.id} title={d.title} sub={titleCase(d.type)} value={<Due day={d.expiresOn!} />} valueSub={relativeDay(d.expiresOn!)} />
          ))}
        </Rows>
      )}
    </WidgetData>
  );
}
