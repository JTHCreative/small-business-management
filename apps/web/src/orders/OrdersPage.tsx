import { useMemo, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { GripVertical, Plus, Search } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { CHANNELS } from "@sbm/schema";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import { useCustomers } from "../data/clients";
import { useEvents } from "../data/events";
import { useCatalog } from "../data/inventory";
import { STATUS_LABEL, useDuplicateSuggestions, useOrderCounts, useOrderQty, useOrderTags, useOrders, type Channel, type OrderStatus } from "../data/orders";
import { countWord, money, shortDate, titleCase, toDate } from "../lib/format";
import { Filters, PageData, PageTitle } from "../ui/bits";
import { ClientPicker } from "./ClientPicker";
import { eventLabel } from "./EventPicker";
import { StatusMenu } from "./StatusMenu";
import { TagEditor } from "./TagEditor";
import { DateFilterButton, TagFilterButton } from "./FilterButtons";
import { ANY_DATE, NO_TAGS, dateBounds, isDateActive, matchesDate, matchesTags, type DateFilter, type TagFilter } from "./filters";
import type { Customer, Order } from "@sbm/schema";
import type { WithId } from "../data/common";
import { Select } from "../ui/Select";

type ColumnKey = "date" | "client" | "channel" | "event" | "status" | "tags" | "qty" | "total";
const COLUMNS: { key: ColumnKey; label: string; right?: boolean }[] = [
  { key: "date", label: "Date" }, { key: "client", label: "Client" }, { key: "channel", label: "Channel" },
  { key: "event", label: "Event" }, { key: "status", label: "Status" }, { key: "tags", label: "Tags" }, { key: "qty", label: "Qty", right: true }, { key: "total", label: "Total", right: true },
];
const DEFAULT_ORDER = COLUMNS.map((c) => c.key);

/** Saved column order, tolerating columns added or removed since it was saved. */
function loadColumnOrder(key: string): ColumnKey[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "[]") as unknown;
    const valid = Array.isArray(saved) ? saved.filter((k): k is ColumnKey => DEFAULT_ORDER.includes(k as ColumnKey)) : [];
    const unique = [...new Set(valid)];
    return [...unique, ...DEFAULT_ORDER.filter((k) => !unique.includes(k))];
  } catch { return DEFAULT_ORDER; }
}
function moveColumn(order: ColumnKey[], from: ColumnKey, to: ColumnKey): ColumnKey[] {
  if (from === to) return order;
  const next = order.filter((k) => k !== from);
  next.splice(order.indexOf(to), 0, from);
  return next;
}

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
  const [item, setItem] = useState("");
  const [eventId, setEventId] = useState("");
  const [dates, setDates] = useState<DateFilter>(ANY_DATE);
  const [tagFilter, setTagFilter] = useState<TagFilter>(NO_TAGS);
  const eventsState = useEvents(businessId);
  const events = useMemo(() => (eventsState.status === "ready" ? eventsState.data.filter((e) => !e.deletedAt) : []), [eventsState]);
  const eventNames = useMemo(() => new Map(events.map((e) => [e.id, e.name])), [events]);
  const bounds = dateBounds(dates);
  const tagsState = useOrderTags(businessId);
  const allTags = useMemo(() => (tagsState.status === "ready" ? tagsState.data.map((t) => t.name) : [])
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })), [tagsState]);
  const catalog = useCatalog(businessId);
  const itemOptions = useMemo(() => (catalog.status === "ready"
    ? catalog.data.rows.map((r) => ({ value: r.variant.id, label: [r.product.name, r.variant.name].filter(Boolean).join(" – ") || r.variant.sku }))
    : []), [catalog]);
  const [pageSize, setPageSize] = useState(PAGE);
  const [reviewing, setReviewing] = useState(false);
  const columnsKey = `sbm.orders.columns.${businessId}`;
  const [columnOrder, setColumnOrder] = useState<ColumnKey[]>(() => loadColumnOrder(columnsKey));
  const [dragging, setDragging] = useState<ColumnKey | null>(null);
  const reorder = (from: ColumnKey, to: ColumnKey) => {
    const next = moveColumn(columnOrder, from, to);
    setColumnOrder(next);
    try { localStorage.setItem(columnsKey, JSON.stringify(next)); } catch { /* storage full or blocked: the order just won't be remembered */ }
  };
  const onHeaderKey = (e: KeyboardEvent, key: ColumnKey) => {
    if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    const i = columnOrder.indexOf(key) + (e.key === "ArrowLeft" ? -1 : 1);
    if (i >= 0 && i < columnOrder.length) reorder(key, columnOrder[i]);
  };
  const suggestions = useDuplicateSuggestions(businessId);
  const canEdit = hasRole(role, "staff");
  const customers = useCustomers(businessId);
  const clients = useMemo(() => (customers.status === "ready" ? customers.data.filter((c) => !c.deletedAt).sort((a, b) => a.name.localeCompare(b.name)) : []), [customers]);

  const state = useOrders(businessId, {
    status: status === "all" ? undefined : status,
    channel: channel === "all" ? undefined : channel,
    // With an event chosen too, the item is matched below instead: one query cannot filter on both without an index for every pairing.
    itemKey: eventId ? undefined : item || undefined,
    eventId: eventId || undefined,
    // Only one "contains" per query, and indexes exist for tags with status and channel but not with an event:
    // with an item or event chosen, the tags are matched below instead.
    tagsAny: item || eventId || tagFilter.tags.length === 0 ? undefined : tagFilter.tags,
    from: bounds.from,
    to: bounds.to,
  }, pageSize);

  const view = useMemo(() => {
    if (state.status !== "ready") return state;
    const hasMore = state.data.length > pageSize;
    const term = search.trim().toLowerCase();
    // Merged copies are the same sale as another order: they live on that order's page, not in the list.
    const page = state.data.slice(0, pageSize).filter((o) => !o.deletedAt && !o.mergedInto && (!eventId || !item || (o.itemKeys ?? []).includes(item))
      // Months that are not next to each other come back as one span; the gaps are dropped here. Likewise "all of these" tags.
      && matchesDate(dates, toDate(o.placedAt)) && matchesTags(tagFilter, o.tags));
    // Suggestions come from their own query, so an older one still shows even when it is not on this page.
    const waiting = suggestions.status === "ready" ? suggestions.data.filter((o) => !o.deletedAt && !o.mergedInto)
      .sort((a, b) => (toDate(b.placedAt)?.getTime() ?? 0) - (toDate(a.placedAt)?.getTime() ?? 0)) : [];
    const shown = reviewing ? waiting : page;
    const orders = term ? shown.filter((o) => (o.customerName ?? "").toLowerCase().includes(term) || o.id.toLowerCase().includes(term)
      || (o.items ?? []).some((i) => i.name.toLowerCase().includes(term)) || (o.tags ?? []).some((t) => t.toLowerCase().includes(term))) : shown;
    return { status: "ready" as const, data: { orders, hasMore: hasMore && !reviewing, searched: Boolean(term), possible: waiting.length } };
  }, [state, pageSize, search, reviewing, suggestions, eventId, item, dates, tagFilter]);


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
            <input type="search" placeholder="Search client, item or tag" aria-label="Search orders by client, item or tag" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <Select aria-label="Item" value={item} onChange={(e) => { setItem(e.target.value); setPageSize(PAGE); }}>
            <option value="">All items</option>
            {itemOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
          <Select aria-label="Event" value={eventId} onChange={(e) => { setEventId(e.target.value); setPageSize(PAGE); }}>
            <option value="">All events</option>
            {events.map((e) => <option key={e.id} value={e.id}>{eventLabel(e)}</option>)}
          </Select>
          <Select aria-label="Channel" value={channel} onChange={(e) => { setChannel(e.target.value as "all" | Channel); setPageSize(PAGE); }}>
            <option value="all">All channels</option>
            {CHANNELS.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}
          </Select>
          <DateFilterButton value={dates} onChange={(v) => { setDates(v); setPageSize(PAGE); }} />
          <TagFilterButton value={tagFilter} allTags={allTags} onChange={(v) => { setTagFilter(v); setPageSize(PAGE); }} />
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
            <p>{searched ? "No orders on this page match that search." : status === "all" && channel === "all" && !item && !eventId && !isDateActive(dates) && tagFilter.tags.length === 0 ? "No orders yet." : "No orders match these filters."}</p>
            {(searched || (dates.kind === "months" && dates.months.length > 1) || tagFilter.tags.length > 0) && hasMore && (
              <p className="muted small">Some of these filters look through the orders loaded so far. Load more to look further back.</p>
            )}
          </div>
        ) : (
          <div className="card table-card">
            <table className="table">
              <thead>
                <tr>
                  {columnOrder.map((key) => {
                    const col = COLUMNS.find((c) => c.key === key)!;
                    return (
                      <th
                        key={key}
                        className={`${col.right ? "right " : ""}col-head${dragging === key ? " dragging" : ""}`}
                        draggable
                        tabIndex={0}
                        title="Drag to reorder (or Alt + arrow keys)"
                        onKeyDown={(e) => onHeaderKey(e, key)}
                        onDragStart={(e: DragEvent) => { setDragging(key); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", key); }}
                        onDragOver={(e: DragEvent) => { if (dragging) e.preventDefault(); }}
                        onDrop={(e: DragEvent) => { e.preventDefault(); if (dragging) reorder(dragging, key); setDragging(null); }}
                        onDragEnd={() => setDragging(null)}
                      >
                        <GripVertical size={12} aria-hidden className="grip" />{col.label}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id} className="clickable" onClick={() => navigate(`/orders/${o.id}`)}>
                    {columnOrder.map((key) => <Cell key={key} column={key} order={o} clients={clients} canEdit={canEdit} currency={business.currency} eventNames={eventNames} allTags={allTags} />)}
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

type CellProps = { column: ColumnKey; order: WithId<Order>; clients: WithId<Customer>[]; canEdit: boolean; currency: string; eventNames: Map<string, string>; allTags: string[] };

function Cell({ column, order: o, clients, canEdit, currency, eventNames, allTags }: CellProps): ReactNode {
  switch (column) {
    case "date": return (
      <td data-label="Date" className="primary">
        <Link to={`/orders/${o.id}`} onClick={(e) => e.stopPropagation()} aria-label={`Order from ${shortDate(toDate(o.placedAt))}, ${o.customerName || "walk-up sale"}`}>
          {shortDate(toDate(o.placedAt))}
        </Link>
        {!!o.mergedFrom?.length && <span className="tag tag-merged" title="The same sale was also recorded elsewhere and merged into this order">Merged</span>}
        {o.possibleDuplicateOf && <span className="tag tag-merged" title="Might be the same sale as another order">Duplicate?</span>}
      </td>
    );
    case "client": return <td data-label="Client"><ClientPicker order={o} clients={clients} canEdit={canEdit} /></td>;
    case "channel": return <td data-label="Channel">{titleCase(o.channel)}</td>;
    case "event": return <td data-label="Event">{o.eventId ? <Link to={`/events/${o.eventId}`} onClick={(e) => e.stopPropagation()}>{eventNames.get(o.eventId) ?? "Event"}</Link> : <span className="muted">–</span>}</td>;
    case "status": return <td data-label="Status"><StatusMenu order={o} canEdit={canEdit} /></td>;
    case "tags": return <td data-label="Tags" className="tags-cell"><TagEditor order={o} allTags={allTags} canEdit={canEdit} compact /></td>;
    case "qty": return <td data-label="Qty" className="right num"><OrderQty order={o} /></td>;
    case "total": return <td data-label="Total" className="right num">{money(o.total, o.currency || currency)}</td>;
  }
}

/** Items on one order: the sum of its line quantities. */
function OrderQty({ order }: { order: WithId<Order> }) {
  // Orders saved before the item summary existed are counted from their lines until the next sync fills it in.
  return order.itemCount !== undefined ? <>{order.itemCount}</> : <LegacyQty orderId={order.id} />;
}

function LegacyQty({ orderId }: { orderId: string }) {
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
