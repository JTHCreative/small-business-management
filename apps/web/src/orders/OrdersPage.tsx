import { useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { CHANNELS } from "@sbm/schema";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import { useCustomers } from "../data/clients";
import { STATUS_LABEL, useDuplicateSuggestions, useOrderCounts, useOrderQty, useOrders, type Channel, type OrderStatus } from "../data/orders";
import { countWord, money, shortDate, titleCase, toDate } from "../lib/format";
import { Filters, PageData, PageTitle } from "../ui/bits";
import { ClientPicker } from "./ClientPicker";
import { StatusMenu } from "./StatusMenu";

const PAGE = 25;
type StatusFilter = "all" | OrderStatus;
const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" }, { value: "paid", label: STATUS_LABEL.paid }, { value: "open", label: STATUS_LABEL.open },
  { value: "shipped", label: STATUS_LABEL.shipped }, { value: "completed", label: STATUS_LABEL.completed },
  { value: "cancelled", label: STATUS_LABEL.cancelled }, { value: "refunded", label: STATUS_LABEL.refunded },
];

export function OrdersPage() {
  const { businessId, business, role } = useBusiness();
  const navigate = useNavigate();
  const [status, setStatus] = useState<StatusFilter>("all");
  const [channel, setChannel] = useState<"all" | Channel>("all");
  const [search, setSearch] = useState("");
  const [pageSize, setPageSize] = useState(PAGE);
  const [reviewing, setReviewing] = useState(false);
  const suggestions = useDuplicateSuggestions(businessId);
  const canEdit = hasRole(role, "staff");
  const customers = useCustomers(businessId);
  const clients = useMemo(() => (customers.status === "ready" ? customers.data.filter((c) => !c.deletedAt).sort((a, b) => a.name.localeCompare(b.name)) : []), [customers]);

  const state = useOrders(businessId, {
    status: status === "all" ? undefined : status,
    channel: channel === "all" ? undefined : channel,
  }, pageSize);

  const view = useMemo(() => {
    if (state.status !== "ready") return state;
    const hasMore = state.data.length > pageSize;
    const term = search.trim().toLowerCase();
    // Merged copies are the same sale as another order: they live on that order's page, not in the list.
    const page = state.data.slice(0, pageSize).filter((o) => !o.deletedAt && !o.mergedInto);
    // Suggestions come from their own query, so an older one still shows even when it is not on this page.
    const waiting = suggestions.status === "ready" ? suggestions.data.filter((o) => !o.deletedAt && !o.mergedInto)
      .sort((a, b) => (toDate(b.placedAt)?.getTime() ?? 0) - (toDate(a.placedAt)?.getTime() ?? 0)) : [];
    const shown = reviewing ? waiting : page;
    const orders = term ? shown.filter((o) => (o.customerName ?? "").toLowerCase().includes(term) || o.id.toLowerCase().includes(term)) : shown;
    return { status: "ready" as const, data: { orders, hasMore: hasMore && !reviewing, searched: Boolean(term), possible: waiting.length } };
  }, [state, pageSize, search, reviewing, suggestions]);


  return (
    <section className="page page-wide">
      <div className="page-head">
        <PageTitle eyebrow="Orders"><OrdersHeadline /></PageTitle>
        {hasRole(role, "staff") && (
          <Link to="/orders/new" className="btn btn-primary"><Plus size={16} aria-hidden /> New order</Link>
        )}
      </div>

      <div className="filter-bar">
        <Filters<StatusFilter> label="Status" value={status} options={STATUS_OPTIONS} onChange={(v) => { setStatus(v); setPageSize(PAGE); }} />
        <div className="filter-row">
          <label className="search">
            <Search size={16} aria-hidden />
            <input type="search" placeholder="Search by client" aria-label="Search orders by client" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <select aria-label="Channel" value={channel} onChange={(e) => { setChannel(e.target.value as "all" | Channel); setPageSize(PAGE); }}>
            <option value="all">All channels</option>
            {CHANNELS.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}
          </select>
        </div>
      </div>

      {view.status === "ready" && (view.data.possible > 0 || reviewing) && (
        <div className="notice hand-set" role="status">
          <span>{reviewing ? "Showing only possible duplicates." : `${view.data.possible} possible duplicate${view.data.possible === 1 ? "" : "s"} to review: the same sale may be recorded twice.`}</span>
          <button type="button" className="linklike" onClick={() => setReviewing((v) => !v)}>{reviewing ? "Show all orders" : "Review"}</button>
        </div>
      )}

      <PageData state={view}>
        {({ orders, hasMore, searched }) => orders.length === 0 ? (
          <div className="card empty">
            <p>{searched ? "No orders on this page match that search." : status === "all" && channel === "all" ? "No orders yet." : "No orders match these filters."}</p>
            {searched && hasMore && <p className="muted small">Search looks through the orders loaded so far. Load more to search further back.</p>}
          </div>
        ) : (
          <div className="card table-card">
            <table className="table">
              <thead>
                <tr><th>Date</th><th>Client</th><th>Channel</th><th>Status</th><th className="right">Qty</th><th className="right">Total</th></tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id} className="clickable" onClick={() => navigate(`/orders/${o.id}`)}>
                    <td data-label="Date" className="primary">
                      <Link to={`/orders/${o.id}`} onClick={(e) => e.stopPropagation()} aria-label={`Order from ${shortDate(toDate(o.placedAt))}, ${o.customerName || "walk-up sale"}`}>
                        {shortDate(toDate(o.placedAt))}
                      </Link>
                      {!!o.mergedFrom?.length && <span className="tag tag-merged" title="The same sale was also recorded elsewhere and merged into this order">Merged</span>}
                      {o.possibleDuplicateOf && <span className="tag tag-merged" title="Might be the same sale as another order">Duplicate?</span>}
                    </td>
                    <td data-label="Client"><ClientPicker order={o} clients={clients} canEdit={canEdit} /></td>
                    <td data-label="Channel">{titleCase(o.channel)}</td>
                    <td data-label="Status"><StatusMenu order={o} canEdit={canEdit} /></td>
                    <td data-label="Qty" className="right num"><OrderQty orderId={o.id} /></td>
                    <td data-label="Total" className="right num">{money(o.total, o.currency || business.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PageData>

      {view.status === "ready" && view.data.hasMore && (
        <button className="btn load-more" onClick={() => setPageSize((n) => n + PAGE)}>Load more</button>
      )}
    </section>
  );
}

/** Items on one order: the sum of its line quantities. */
function OrderQty({ orderId }: { orderId: string }) {
  const { businessId } = useBusiness();
  const qty = useOrderQty(businessId, orderId);
  if (qty.status === "loading") return <span className="muted">…</span>;
  if (qty.status === "error") return <span className="muted">–</span>;
  return <>{qty.data}</>;
}

/** "six to ship, one unpaid." Plain "orders" until the counts arrive. */
function OrdersHeadline() {
  const { businessId } = useBusiness();
  const counts = useOrderCounts(businessId);
  if (counts.status !== "ready") return <>Orders</>;
  const { toShip, unpaid } = counts.data;
  if (toShip === 0 && unpaid === 0) return <>All caught <span className="accent-word">up.</span></>;
  if (unpaid === 0) return <>{countWord(toShip)} to <span className="accent-word">ship.</span></>;
  return <>{countWord(toShip)} to ship, <span className="accent-word">{countWord(unpaid)} unpaid.</span></>;
}
