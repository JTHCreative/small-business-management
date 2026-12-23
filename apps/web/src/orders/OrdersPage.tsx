import { useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { Check, Eye, EyeOff, GitMerge, GripVertical, Pencil, Plus, Search } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { CHANNELS } from "@sbm/schema";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import { useCustomers } from "../data/clients";
import { useEvents } from "../data/events";
import { useCatalog } from "../data/inventory";
import { STATUS_LABEL, setOrderHidden, useDuplicateSuggestions, useOrderCounts, useOrderQty, useOrderTags, useOrders, type Channel, type OrderStatus } from "../data/orders";
import { useUser } from "../auth/AuthProvider";
import { saveListScroll, takeReturnScroll, useSessionState } from "../lib/useSessionState";
import { countWord, money, shortDate, titleCase, toDate } from "../lib/format";
import { PageData, PageTitle, explain } from "../ui/bits";
import { ClientPicker } from "./ClientPicker";
import { EventPicker, eventLabel } from "./EventPicker";
import { StatusMenu } from "./StatusMenu";
import { TagEditor } from "./TagEditor";
import { BulkEditBar } from "./BulkEdit";
import { selectionState } from "../data/inventory";
import { useTickRange } from "../lib/tickRange";
import { useMarquee } from "../lib/useMarquee";
import { DateFilterButton, TagFilterButton } from "./FilterButtons";
import { ANY_DATE, NO_TAGS, dateBounds, isDateActive, matchesDate, matchesTags, type DateFilter, type TagFilter } from "./filters";
import type { Customer, Order, ShopEvent } from "@sbm/schema";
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
/** The status chips, in the order a shop works through them. */
const STATUS_CHIPS: OrderStatus[] = ["paid", "open", "shipped", "completed", "cancelled", "refunded"];

export function OrdersPage() {
  const { businessId, business, role } = useBusiness();
  const navigate = useNavigate();
  const user = useUser();
  // Every choice is kept for the session, so opening an order and coming back finds the list as it was left.
  const mem = (name: string) => `sbm.orders.${name}.${businessId}`;
  const [statuses, setStatuses] = useSessionState<OrderStatus[]>(mem("statuses"), []);
  const [channel, setChannel] = useSessionState<"all" | Channel>(mem("channel"), "all");
  const [search, setSearch] = useSessionState(mem("search"), "");
  const [item, setItem] = useSessionState(mem("item"), "");
  const [eventId, setEventId] = useSessionState(mem("event"), "");
  const [dates, setDates] = useSessionState<DateFilter>(mem("dates"), ANY_DATE);
  const [tagFilter, setTagFilter] = useSessionState<TagFilter>(mem("tags"), NO_TAGS);
  const [showHidden, setShowHidden] = useSessionState(mem("hidden"), false);
  const [justHidden, setJustHidden] = useState<{ id: string; name: string } | null>(null);
  const [hideError, setHideError] = useState<string | null>(null);
  const [hides, setHides] = useState(0);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [bulkDone, setBulkDone] = useState<string | null>(null);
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
  const [pageSize, setPageSize] = useSessionState(mem("pageSize"), PAGE);
  const [reviewing, setReviewing] = useState(false);
  const columnsKey = `sbm.orders.columns.${businessId}`;
  const [columnOrder, setColumnOrder] = useState<ColumnKey[]>(() => loadColumnOrder(columnsKey));
  const [dragging, setDragging] = useState<ColumnKey | null>(null);
  const reorder = (from: ColumnKey, to: ColumnKey) => {
    const next = moveColumn(columnOrder, from, to);
    setColumnOrder(next);
    try { localStorage.setItem(columnsKey, JSON.stringify(next)); } catch { /* storage full or blocked: the order just won't be remembered */ }
  };
  // Columns move only while rearranging is switched on (the pencil past the last column), so a stray drag does nothing.
  const [arranging, setArranging] = useState(false);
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
    hiddenOnly: showHidden,
    statuses,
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
    // Every filter is checked here too: the query cannot always do them all (an item with an event, months with gaps,
    // "all of these" tags, the hidden list), and checking again what it did is harmless.
    // The hidden list comes back unsorted (see useOrders): newest first here, like the rest.
    const rows = showHidden ? [...state.data].sort((a, b) => (toDate(b.placedAt)?.getTime() ?? 0) - (toDate(a.placedAt)?.getTime() ?? 0)) : state.data;
    const page = rows.slice(0, pageSize).filter((o) => !o.deletedAt && !o.mergedInto && Boolean(o.hidden) === showHidden
      && (statuses.length === 0 || statuses.includes(o.status)) && (channel === "all" || o.channel === channel)
      && (!item || (o.itemKeys ?? []).includes(item)) && (!eventId || o.eventId === eventId)
      && matchesDate(dates, toDate(o.placedAt)) && matchesTags(tagFilter, o.tags));
    // Suggestions come from their own query, so an older one still shows even when it is not on this page.
    const waiting = suggestions.status === "ready" ? suggestions.data.filter((o) => !o.deletedAt && !o.mergedInto && !o.hidden)
      .sort((a, b) => (toDate(b.placedAt)?.getTime() ?? 0) - (toDate(a.placedAt)?.getTime() ?? 0)) : [];
    const shown = reviewing && !showHidden ? waiting : page;
    const orders = term ? shown.filter((o) => (o.customerName ?? "").toLowerCase().includes(term) || o.id.toLowerCase().includes(term)
      || (o.items ?? []).some((i) => i.name.toLowerCase().includes(term)) || (o.tags ?? []).some((t) => t.toLowerCase().includes(term))) : shown;
    return { status: "ready" as const, data: { orders, hasMore: hasMore && !reviewing, searched: Boolean(term), possible: waiting.length } };
  }, [state, pageSize, search, reviewing, suggestions, eventId, item, dates, tagFilter, statuses, channel, showHidden]);

  // Coming back from an order: once the rows are drawn, scroll to where the list was left.
  const returnTo = useRef(takeReturnScroll(`orders.${businessId}`));
  useLayoutEffect(() => {
    if (returnTo.current === null || view.status !== "ready") return;
    window.scrollTo(0, returnTo.current);
    returnTo.current = null;
  }, [view]);
  // Remember how far down the list is, as it scrolls. A layout effect, so the listener is gone before the next page draws:
  // that page's own scrolling must not be saved as this list's.
  useLayoutEffect(() => {
    let frame = 0;
    const onScroll = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => saveListScroll(`orders.${businessId}`, window.scrollY)); };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", onScroll); };
  }, [businessId]);

  // Only ticked orders still on screen count: a filter change can take some out of view.
  const shownIds = view.status === "ready" ? view.data.orders.map((o) => o.id) : [];
  const chosen = shownIds.filter((id) => ticked.has(id));
  const tickState = selectionState(shownIds, ticked);
  const tickProps = useTickRange(shownIds, setTicked);
  const tableBox = useRef<HTMLDivElement>(null);
  useMarquee(canEdit, tableBox, ticked, setTicked);
  const toggleAll = () => setTicked(tickState === "all" ? new Set() : new Set(shownIds));

  const toggleStatus = (s: OrderStatus) => { setStatuses((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s])); setPageSize(PAGE); };
  async function hide(o: { id: string; customerName?: string }, hidden: boolean) {
    setHideError(null);
    try {
      await setOrderHidden(businessId, user.uid, o.id, hidden);
      setJustHidden(hidden ? { id: o.id, name: o.customerName || "Walk-up sale" } : null);
      setHides((n) => n + 1);
    } catch (e) { setHideError(explain(e, hidden ? "Couldn't hide that order." : "Couldn't bring that order back.")); }
  }


  return (
    <section className="page page-wide">
      <div className="page-head">
        <PageTitle eyebrow="Orders"><OrdersHeadline refresh={hides} /></PageTitle>
        {hasRole(role, "staff") && (
          <Link to="/orders/new" className="btn btn-primary"><Plus size={16} aria-hidden /> New order</Link>
        )}
      </div>

      <div className="filter-bar">
        <div className="chip-row" role="group" aria-label="Status">
          <button type="button" className={`chip${statuses.length === 0 ? " chip-on" : ""}`} aria-pressed={statuses.length === 0}
            onClick={() => { setStatuses([]); setPageSize(PAGE); }}>All</button>
          {STATUS_CHIPS.map((s) => (
            <button key={s} type="button" className={`chip${statuses.includes(s) ? " chip-on" : ""}`} aria-pressed={statuses.includes(s)} onClick={() => toggleStatus(s)}>
              {STATUS_LABEL[s]}
            </button>
          ))}
          <span className="chip-divider" aria-hidden />
          <button type="button" className={`chip${showHidden ? " chip-on" : ""}`} aria-pressed={showHidden}
            title="Show only the orders you hid" onClick={() => { setShowHidden((v) => !v); setPageSize(PAGE); }}>
            <EyeOff size={14} aria-hidden /> Hidden
          </button>
        </div>
        <div className="filter-row">
          <label className="search">
            <Search size={16} aria-hidden />
            <input type="search" placeholder="Search client, item or tag" aria-label="Search orders by client, item or tag" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <Select aria-label="Item" className={item ? "is-active" : undefined} value={item} onChange={(e) => { setItem(e.target.value); setPageSize(PAGE); }}>
            <option value="">All items</option>
            {itemOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
          <Select aria-label="Event" className={eventId ? "is-active" : undefined} value={eventId} onChange={(e) => { setEventId(e.target.value); setPageSize(PAGE); }}>
            <option value="">All events</option>
            {events.map((e) => <option key={e.id} value={e.id}>{eventLabel(e)}</option>)}
          </Select>
          <Select aria-label="Channel" className={channel !== "all" ? "is-active" : undefined} value={channel} onChange={(e) => { setChannel(e.target.value as "all" | Channel); setPageSize(PAGE); }}>
            <option value="all">All channels</option>
            {CHANNELS.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}
          </Select>
          <DateFilterButton value={dates} onChange={(v) => { setDates(v); setPageSize(PAGE); }} />
          <TagFilterButton value={tagFilter} allTags={allTags} onChange={(v) => { setTagFilter(v); setPageSize(PAGE); }} />
        </div>
      </div>

      {showHidden && (
        <div className="notice hand-set" role="status">
          <span>Showing only hidden orders. They still count in Money.</span>
          <button type="button" className="linklike" onClick={() => { setShowHidden(false); setPageSize(PAGE); }}>Back to all orders</button>
        </div>
      )}
      {justHidden && !showHidden && (
        <div className="notice hand-set" role="status">
          <span>Hid the order from {justHidden.name}. Find it again under Hidden.</span>
          <button type="button" className="linklike" onClick={() => void hide(justHidden, false)}>Undo</button>
        </div>
      )}
      {hideError && <p className="form-error" role="alert">{hideError}</p>}
      {bulkDone && chosen.length === 0 && <div className="notice" role="status">{bulkDone}</div>}
      {view.status === "ready" && !showHidden && (view.data.possible > 0 || reviewing) && (
        <div className="notice hand-set" role="status">
          <span>{reviewing ? "Showing only possible duplicates." : `${view.data.possible} possible duplicate${view.data.possible === 1 ? "" : "s"} to review: the same sale may be recorded twice.`}</span>
          <button type="button" className="linklike" onClick={() => setReviewing((v) => !v)}>{reviewing ? "Show all orders" : "Review"}</button>
        </div>
      )}

      <PageData state={view}>
        {({ orders, hasMore, searched }) => orders.length === 0 ? (
          <div className="card empty">
            <p>{searched ? "No orders on this page match that search." : showHidden ? "No hidden orders match these filters." : statuses.length === 0 && channel === "all" && !item && !eventId && !isDateActive(dates) && tagFilter.tags.length === 0 ? "No orders yet." : "No orders match these filters."}</p>
            {(searched || (dates.kind === "months" && dates.months.length > 1) || tagFilter.tags.length > 0) && hasMore && (
              <p className="muted small">Some of these filters look through the orders loaded so far. Load more to look further back.</p>
            )}
          </div>
        ) : (
          <div className="card table-card" ref={tableBox}>
            {arranging && <p className="arrange-hint muted small" role="status">Drag a column heading to move it, or focus one and press Alt + arrow keys. Press the tick when you're done.</p>}
            <table className="table">
              <thead>
                <tr>
                  {canEdit && (
                    <th className="narrow">
                      <input type="checkbox" aria-label="Select all orders shown" checked={tickState === "all"}
                        ref={(el) => { if (el) el.indeterminate = tickState === "some"; }} onChange={toggleAll} />
                    </th>
                  )}
                  {columnOrder.map((key) => {
                    const col = COLUMNS.find((c) => c.key === key)!;
                    if (!arranging) return <th key={key} className={col.right ? "right" : undefined}>{col.label}</th>;
                    return (
                      <th
                        key={key}
                        className={`${col.right ? "right " : ""}col-head${dragging === key ? " dragging" : ""}`}
                        draggable
                        tabIndex={0}
                        title="Drag to move this column (or Alt + arrow keys)"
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
                  <th className="narrow right col-edit">
                    <button type="button" className={`icon-btn col-edit-btn${arranging ? " on" : ""}`} aria-pressed={arranging} onClick={() => setArranging((v) => !v)}
                      aria-label={arranging ? "Done rearranging columns" : "Rearrange columns"} title={arranging ? "Done rearranging" : "Rearrange columns"}>
                      {arranging ? <Check size={16} aria-hidden /> : <Pencil size={15} aria-hidden />}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id} data-row-id={o.id} className={`clickable${ticked.has(o.id) ? " ticked" : ""}`} onClick={() => navigate(`/orders/${o.id}`)}>
                    {canEdit && (
                      <td className="narrow" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" aria-label={`Select the order from ${o.customerName || "a walk-up sale"}, ${shortDate(toDate(o.placedAt))}`}
                          checked={ticked.has(o.id)} {...tickProps(o.id)} />
                      </td>
                    )}
                    {columnOrder.map((key) => <Cell key={key} column={key} order={o} clients={clients} canEdit={canEdit} currency={business.currency} events={events} eventNames={eventNames} allTags={allTags} />)}
                    {!canEdit && <td className="narrow" />}
                    {canEdit && (
                      <td className="narrow row-actions">
                        <button type="button" className="icon-btn hide-btn" onClick={(e) => { e.stopPropagation(); void hide(o, !o.hidden); }}
                          aria-label={o.hidden ? `Unhide the order from ${o.customerName || "a walk-up sale"}` : `Hide the order from ${o.customerName || "a walk-up sale"}`}
                          title={o.hidden ? "Unhide" : "Hide from this list"}>
                          {o.hidden ? <Eye size={16} aria-hidden /> : <EyeOff size={16} aria-hidden />}
                        </button>
                      </td>
                    )}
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
      {/* After the list, floating at the bottom of the window: it never pushes the rows about, mid-drag included. */}
      {canEdit && chosen.length > 0 && (
        <BulkEditBar orderIds={chosen} clients={clients} events={events} allTags={allTags}
          onDone={(msg) => { setTicked(new Set()); setBulkDone(msg); setHides((n) => n + 1); }} onClear={() => setTicked(new Set())} />
      )}
    </section>
  );
}

type CellProps = {
  column: ColumnKey; order: WithId<Order>; clients: WithId<Customer>[]; canEdit: boolean; currency: string;
  events: WithId<ShopEvent>[]; eventNames: Map<string, string>; allTags: string[];
};

function Cell({ column, order: o, clients, canEdit, currency, events, eventNames, allTags }: CellProps): ReactNode {
  switch (column) {
    case "date": return (
      <td data-label="Date" className="primary">
        <Link to={`/orders/${o.id}`} onClick={(e) => e.stopPropagation()} aria-label={`Order from ${shortDate(toDate(o.placedAt))}, ${o.customerName || "walk-up sale"}`}>
          {shortDate(toDate(o.placedAt))}
        </Link>
        {!!o.mergedFrom?.length && <span className="merged-mark" title="Merged" role="img" aria-label="Merged"><GitMerge size={14} aria-hidden /></span>}
        {o.possibleDuplicateOf && <span className="tag tag-merged" title="Might be the same sale as another order">Duplicate?</span>}
      </td>
    );
    case "client": return <td data-label="Client"><ClientPicker order={o} clients={clients} canEdit={canEdit} /></td>;
    case "channel": return <td data-label="Channel">{titleCase(o.channel)}</td>;
    case "event": return (
      <td data-label="Event">
        {canEdit ? <EventPicker order={o} events={events} canEdit />
          : o.eventId ? <Link to={`/events/${o.eventId}`} onClick={(e) => e.stopPropagation()}>{eventNames.get(o.eventId) ?? "Event"}</Link> : <span className="muted">–</span>}
      </td>
    );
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
function OrdersHeadline({ refresh }: { refresh: number }) {
  const { businessId } = useBusiness();
  const counts = useOrderCounts(businessId, refresh);
  if (counts.status !== "ready") return <>Orders</>;
  const { toShip, unpaid } = counts.data;
  if (toShip === 0 && unpaid === 0) return <>All caught <span className="accent-word">up.</span></>;
  if (unpaid === 0) return <>{countWord(toShip)} to <span className="accent-word">ship.</span></>;
  return <>{countWord(toShip)} to ship, <span className="accent-word">{countWord(unpaid)} unpaid.</span></>;
}
