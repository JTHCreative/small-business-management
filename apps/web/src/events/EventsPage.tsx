import { useMemo, useRef, useState, type RefObject } from "react";
import { useTickRange } from "../lib/tickRange";
import { useMarquee } from "../lib/useMarquee";
import { useUser } from "../auth/AuthProvider";
import { DragId, TOUCH_ONLY, TouchOver, dragProps, useDropTarget, useTouchDrag, type Drag } from "../ui/dragDrop";
import { ChevronLeft, ChevronRight, MapPin, Plus, Search } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import type { ShopEvent } from "@sbm/schema";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { NO_TOTALS, bulkEditEvents, datesOnDrop, monthGrid, onDay, setEventDates, totalsByEvent, useEvents, useLinkedOrders, type EventTotals } from "../data/events";
import { money, toDate } from "../lib/format";
import { Filters, PageData, explain } from "../ui/bits";
import { InfoTip } from "../ui/InfoTip";
import { Select } from "../ui/Select";
import { Dialog } from "../ui/Dialog";
import { EventForm } from "./EventForm";
import { FindEvents, useEventFinder } from "./FindEvents";

type Show = "upcoming" | "tbd" | "past" | "all";
type Ev = WithId<ShopEvent>;
/** A day as a drop target's key, "day:2026-12-23", in local time. */
const dayDrop = (d: Date) => `day:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dayOfDrop = (key: string) => { const [y, m, d] = key.slice(4).split("-").map(Number); return new Date(y, m - 1, d); };
const longDay = (d: Date) => d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Jun 14" or "Jun 14 – 16" or "Jun 30 – Jul 2", with the time for a single-day event. */
export function eventWhen(e: Pick<ShopEvent, "startsAt" | "endsAt">): string {
  const s = toDate(e.startsAt);
  if (!s) return "TBD";
  const end = toDate(e.endsAt);
  const day = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (!end || end.toDateString() === s.toDateString()) return `${day(s)}, ${time(s)}${end ? ` – ${time(end)}` : ""}`;
  return `${day(s)} – ${end.getMonth() === s.getMonth() ? end.getDate() : day(end)}`;
}

export function EventsPage() {
  const user = useUser();
  const { businessId, business, role } = useBusiness();
  const navigate = useNavigate();
  const canEdit = hasRole(role, "staff");
  const eventsState = useEvents(businessId);
  const linked = useLinkedOrders(businessId);
  const [adding, setAdding] = useState<Date | true | null>(null);
  const [finding, setFinding] = useState(false);
  // Kept here, not in the dialog, so closing it doesn't throw away a search that is running or done.
  const finder = useEventFinder(businessId);
  const [editing, setEditing] = useState<Ev | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [touchOver, setTouchOver] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; event: Ev; undo?: { startsAt: Date; endsAt?: Date } | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState<Show>("upcoming");
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [bulkDone, setBulkDone] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const windowRef = useRef<HTMLElement>(null);

  const totals = useMemo(() => (linked.status === "ready" ? totalsByEvent(linked.data) : new Map<string, EventTotals>()), [linked]);
  const data = useMemo(() => (eventsState.status === "ready"
    ? { status: "ready" as const, data: eventsState.data.filter((e) => !e.deletedAt) }
    : eventsState), [eventsState]);
  const list = data.status === "ready" ? data.data : [];
  const find = (id: string) => list.find((e) => e.id === id);
  // Only ticked events still shown in the window count: a filter change can take some out of view.
  const shownIds = rowsFor(windowLists(list), show).map((e) => e.id);
  const chosen = shownIds.filter((id) => ticked.has(id));
  const tickProps = useTickRange(shownIds, setTicked, () => setBulkDone(null));
  useMarquee(canEdit && !TOUCH_ONLY, listRef, ticked, setTicked, () => setBulkDone(null), windowRef);

  async function save(e: Ev, dates: { startsAt: Date; endsAt?: Date } | null, text: string) {
    setError(null);
    const before = toDate(e.startsAt) ? { startsAt: toDate(e.startsAt)!, ...(toDate(e.endsAt) ? { endsAt: toDate(e.endsAt)! } : {}) } : null;
    try {
      await setEventDates(businessId, user.uid, e.id, dates);
      setNote({ text, event: e, undo: before });
    } catch (err) { setError(explain(err, "Couldn't move that event. Try again.")); }
  }
  /** Onto a day: a TBD event starts there at 9am; a dated one moves whole, keeping its times and length. */
  function toDay(id: string, day: Date) {
    const e = find(id);
    if (!e) return;
    const start = toDate(e.startsAt);
    if (start && start.toDateString() === day.toDateString()) return;
    const dates = datesOnDrop(e, day, toDate);
    void save(e, dates, start ? `Moved ${e.name} to ${eventWhen(dates)}.` : `${e.name} is set for ${eventWhen(dates)}.`);
  }
  /** Back into the list: the event loses its dates and is TBD again. */
  function toList(id: string) {
    const e = find(id);
    if (!e?.startsAt) return;
    void save(e, null, `${e.name} is TBD again.`);
  }

  const touchDrag = useTouchDrag<Ev>(canEdit, {
    onStart: setDragging,
    onOver: setTouchOver,
    onDrop: (id, key) => { if (key.startsWith("day:")) toDay(id, dayOfDrop(key)); else if (key === "bucket") toList(id); },
    onEnd: () => { setDragging(null); setTouchOver(null); },
  }, (e) => e.name);
  const drag = dragProps<Ev>(canEdit, touchDrag, setDragging);

  return (
    <TouchOver.Provider value={touchOver}>
    <DragId.Provider value={dragging}>
    <section className="page page-wide">
      <div className="page-head">
        <h1>Events</h1>
        <div className="spacer" />
        {canEdit && (
          <div className="new-event-head">
            <button className="btn" onClick={() => setFinding(true)}><Search size={16} aria-hidden /> Find events</button>
            <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={16} aria-hidden /> New event</button>
          </div>
        )}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {note && (
        <div className="notice hand-set" role="status">
          <span>{note.text}</span>
          {note.undo !== undefined && (
            <button type="button" className="linklike" onClick={() => { const { event, undo } = note; setNote(null); void setEventDates(businessId, user.uid, event.id, undo ?? null).catch((err) => setError(explain(err, "Couldn't undo. Try again."))); }}>Undo</button>
          )}
          {find(note.event.id)?.startsAt && <button type="button" className="linklike" onClick={() => { setEditing(find(note.event.id)!); setNote(null); }}>Change times</button>}
          <button type="button" className="linklike" onClick={() => setNote(null)}>Dismiss</button>
        </div>
      )}

      <PageData state={data}>
        {(events) => (
          // The calendar on the left, every event in a window on the right (under the calendar on narrow screens), as on Social.
          <div className={`events-layout${dragging ? " is-dragging" : ""}`}>
            <div className="events-main">
              <Calendar events={events} totals={totals} canEdit={canEdit} drag={drag} dragging={dragging} onDrop={toDay} onPickDay={canEdit ? (d) => setAdding(d) : undefined} />
            </div>
            <div className="events-side">
              {canEdit && <button className="btn btn-primary events-new" onClick={() => setAdding(true)}><Plus size={16} aria-hidden /> New event</button>}
              {canEdit && <button className="btn events-new" onClick={() => setFinding(true)}><Search size={16} aria-hidden /> Find events</button>}
              <EventWindow events={events} totals={totals} currency={business.currency} canEdit={canEdit} drag={drag} dragging={dragging} onDrop={toList}
                show={show} setShow={(v) => { setShow(v); setBulkDone(null); }} ticked={ticked} tickProps={tickProps} listRef={listRef} windowRef={windowRef} />
            </div>
          </div>
        )}
      </PageData>
      {bulkDone && chosen.length === 0 && <div className="notice" role="status">{bulkDone}</div>}
      {canEdit && chosen.length > 0 && (
        <EventBulkBar events={chosen.map((id) => find(id)!).filter(Boolean)} canDelete={hasRole(role, "owner")}
          onDone={(msg) => { setTicked(new Set()); setBulkDone(msg); }} onClear={() => setTicked(new Set())} />
      )}

      {finding && (
        <Dialog title="Find events" wide onClose={() => setFinding(false)}>
          <FindEvents finder={finder} events={list} />
        </Dialog>
      )}
      {adding && (
        <Dialog title="New event" onClose={() => setAdding(null)}>
          <EventForm
            defaultStart={adding instanceof Date ? new Date(adding.getFullYear(), adding.getMonth(), adding.getDate(), 9, 0) : undefined}
            onCancel={() => setAdding(null)}
            onSaved={(id) => navigate(`/events/${id}`)}
          />
        </Dialog>
      )}
      {editing && (
        <Dialog title="Edit event" onClose={() => setEditing(null)}>
          <EventForm event={editing} onCancel={() => setEditing(null)} onSaved={() => setEditing(null)} />
        </Dialog>
      )}
    </section>
    </DragId.Provider>
    </TouchOver.Provider>
  );
}

/** The window's events in the order it shows them: upcoming soonest first, then TBD (still to come), then past. */
function windowLists(events: Ev[]) {
  const now = Date.now();
  const startOf = (e: ShopEvent) => toDate(e.startsAt)?.getTime();
  const endOf = (e: ShopEvent) => (toDate(e.endsAt) ?? toDate(e.startsAt))?.getTime() ?? 0;
  const tbd = events.filter((e) => startOf(e) === undefined).sort((a, b) => a.name.localeCompare(b.name));
  const dated = events.filter((e) => startOf(e) !== undefined);
  const upcoming = dated.filter((e) => endOf(e) >= now).sort((a, b) => startOf(a)! - startOf(b)!);
  const past = dated.filter((e) => endOf(e) < now).sort((a, b) => startOf(b)! - startOf(a)!);
  return { upcoming, tbd, past, now, startOf, endOf };
}
const rowsFor = (l: ReturnType<typeof windowLists>, show: Show) =>
  show === "upcoming" ? [...l.upcoming, ...l.tbd] : show === "tbd" ? l.tbd : show === "past" ? l.past : [...l.upcoming, ...l.tbd, ...l.past];

/**
 * The window beside the calendar: every event, with what each brought in. Events
 * with no date yet (TBD) wait here; drag one onto a day to give it a date, or a
 * dated one back here to make it TBD again.
 */
function EventWindow({ events, totals, currency, canEdit, drag, dragging, onDrop, show, setShow, ticked, tickProps, listRef, windowRef }: {
  events: Ev[]; totals: Map<string, EventTotals>; currency: string; canEdit: boolean; drag: Drag<Ev>; dragging: string | null; onDrop(id: string): void;
  show: Show; setShow(s: Show): void; ticked: Set<string>; tickProps: ReturnType<typeof useTickRange>;
  listRef: RefObject<HTMLUListElement | null>; windowRef: RefObject<HTMLElement | null>;
}) {
  const target = useDropTarget(canEdit, "bucket", onDrop);
  const lists = windowLists(events);
  const { upcoming, tbd, past, now, startOf, endOf } = lists;
  const rows = rowsFor(lists, show);

  return (
    <aside ref={windowRef} className={`card event-window${target.over ? " drop-over" : ""}`} aria-label="Events" {...target.props}>
      <div className="bucket-head">
        <h2>Events</h2>
        {canEdit && events.length > 0 && (
          <InfoTip label="How to move and tick events">
            <ul className="tip-list">
              <li>{TOUCH_ONLY ? "Press and hold an event, then drag it" : "Drag an event"} onto a day to give it a date.</li>
              <li>Drag it back here to make it TBD again.</li>
              {!TOUCH_ONLY && <li>To tick several, drag across a blank part of this window or shift-click the tick boxes.</li>}
            </ul>
          </InfoTip>
        )}
      </div>
      <Filters<Show> label="Show" value={show} onChange={setShow} options={[
        { value: "upcoming", label: `Upcoming (${upcoming.length + tbd.length})` }, { value: "tbd", label: `TBD (${tbd.length})` },
        { value: "past", label: `Past (${past.length})` }, { value: "all", label: `All (${events.length})` },
      ]} />
      {rows.length === 0 ? (
        <p className="muted bucket-empty">
          {events.length === 0 ? "No events yet. Add one, even before you know the date, then drag it onto the calendar once you do."
            : show === "tbd" ? "Every event has a date." : show === "upcoming" ? "Nothing coming up." : "No past events yet."}
        </p>
      ) : (
        <ul className="bucket-list" ref={listRef}>
          {rows.map((e) => {
            const t = totals.get(e.id) ?? NO_TOTALS;
            const isTbd = startOf(e) === undefined;
            const isPast = !isTbd && endOf(e) < now;
            return (
              <li key={e.id} data-row-id={e.id} className="event-row">
                {canEdit && (
                  <input type="checkbox" className="event-tick" aria-label={`Select ${e.name}`} checked={ticked.has(e.id)} {...tickProps(e.id)} />
                )}
                <Link to={`/events/${e.id}`} className={`event-card${isPast ? " past" : ""}${isTbd ? " tbd" : ""}${dragging === e.id ? " dragging" : ""}${ticked.has(e.id) ? " ticked" : ""}`} {...drag(e)}>
                  <strong className="event-card-name">{e.name}</strong>
                  <span className="event-card-when">{isTbd ? <span className="tag tag-tbd">TBD</span> : eventWhen(e)}</span>
                  {e.location && <span className="event-card-where"><MapPin size={12} aria-hidden /> {e.location}</span>}
                  {(t.orders > 0 || isPast) && (
                    <span className="event-card-totals muted small">
                      <span>{t.orders} {t.orders === 1 ? "order" : "orders"}</span><span className="num">{money(t.revenue, currency)}</span>
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}

type BulkField = "tbd" | "location" | "delete";

/** Appears when events are ticked: make them TBD, set where they are, or (owners) delete them. */
function EventBulkBar({ events, canDelete, onDone, onClear }: { events: Ev[]; canDelete: boolean; onDone(message: string): void; onClear(): void }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [field, setField] = useState<BulkField>("tbd");
  const [location, setLocation] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = events.length;
  const word = `${n} event${n === 1 ? "" : "s"}`;

  async function apply() {
    setBusy(true); setError(null);
    try {
      const change = field === "location" ? { field, location } as const : { field } as const;
      const count = await bulkEditEvents(businessId, user.uid, events.map((e) => e.id), change);
      const done = `${count} event${count === 1 ? "" : "s"}`;
      setAsking(false);
      onDone(field === "tbd" ? `${done} made TBD.` : field === "delete" ? `${done} deleted.` : location.trim() ? `${done} moved to ${location.trim()}.` : `${done} cleared of their location.`);
    } catch (e) {
      setError(explain(e, "Couldn't make that change. Try again."));
    } finally {
      setBusy(false);
    }
  }
  const start = () => (field === "delete" ? setAsking(true) : void apply());

  return (
    <div className="notice bulk-bar" role="region" aria-label="Change the selected events">
      <span><strong>{n}</strong> selected</span>
      <Select aria-label="What to do" value={field} onChange={(e) => { setField(e.target.value as BulkField); setError(null); }} disabled={busy}>
        <option value="tbd">Make TBD (clear the dates)</option>
        <option value="location">Set the location</option>
        {canDelete && <option value="delete">Delete</option>}
      </Select>
      {field === "location" && (
        <input className="bulk-input" type="text" value={location} maxLength={300} placeholder="No location" aria-label="New location" autoFocus disabled={busy}
          onChange={(e) => setLocation(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void apply(); } }} />
      )}
      <button type="button" className="btn btn-primary" onClick={start} disabled={busy}>{busy ? "Applying…" : field === "delete" ? `Delete ${word}` : `Apply to ${word}`}</button>
      <button type="button" className="linklike" onClick={onClear} disabled={busy}>Clear</button>
      {error && <span className="form-error small" role="alert">{error}</span>}
      {asking && (
        <Dialog title={`Delete ${word}?`} onClose={() => setAsking(false)}>
          <p>
            {events.slice(0, 5).map((e) => e.name).join(", ")}{n > 5 ? ` and ${n - 5} more` : ""} will be deleted. Their orders stay, but are no longer
            linked to an event. This can't be undone.
          </p>
          <div className="dialog-actions">
            <button className="btn" onClick={() => setAsking(false)} disabled={busy}>Keep them</button>
            <button className="btn btn-primary" onClick={apply} disabled={busy}>{busy ? "Deleting…" : `Delete ${word}`}</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function Calendar({ events, totals, canEdit, drag, dragging, onDrop, onPickDay }: {
  events: Ev[]; totals: Map<string, EventTotals>; canEdit: boolean; drag: Drag<Ev>; dragging: string | null; onDrop(id: string, day: Date): void; onPickDay?: (d: Date) => void;
}) {
  const today = new Date();
  const [cursor, setCursor] = useState({ year: today.getFullYear(), month: today.getMonth() });
  const weeks = monthGrid(cursor.year, cursor.month);
  const step = (n: number) => { const d = new Date(cursor.year, cursor.month + n, 1); setCursor({ year: d.getFullYear(), month: d.getMonth() }); };
  const title = new Date(cursor.year, cursor.month, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });

  return (
    <div className="card calendar">
      <div className="calendar-head">
        <button type="button" className="icon-btn" onClick={() => step(-1)} aria-label="Previous month"><ChevronLeft size={18} aria-hidden /></button>
        <h2 aria-live="polite">{title}</h2>
        <button type="button" className="icon-btn" onClick={() => step(1)} aria-label="Next month"><ChevronRight size={18} aria-hidden /></button>
        <button type="button" className="btn" onClick={() => setCursor({ year: today.getFullYear(), month: today.getMonth() })}>Today</button>
      </div>
      <div className="calendar-grid" role="grid" aria-label={title}>
        {WEEKDAYS.map((d) => <div key={d} className="calendar-dow" role="columnheader">{d}</div>)}
        {weeks.flat().map((day) => (
          <DayCell key={day.toISOString()} day={day} events={events.filter((e) => onDay(e, day, toDate))} totals={totals} outside={day.getMonth() !== cursor.month}
            isToday={day.toDateString() === today.toDateString()} canEdit={canEdit} drag={drag} dragging={dragging} onDrop={onDrop} onPickDay={onPickDay} />
        ))}
      </div>
    </div>
  );
}

/** One day of the calendar: its events, and a place to drop one. */
function DayCell({ day, events, totals, outside, isToday, canEdit, drag, dragging, onDrop, onPickDay }: {
  day: Date; events: Ev[]; totals: Map<string, EventTotals>; outside: boolean; isToday: boolean; canEdit: boolean;
  drag: Drag<Ev>; dragging: string | null; onDrop(id: string, day: Date): void; onPickDay?: (d: Date) => void;
}) {
  const target = useDropTarget(canEdit, dayDrop(day), (id) => onDrop(id, day));
  const here = [...events].sort((a, b) => (toDate(a.startsAt)?.getTime() ?? 0) - (toDate(b.startsAt)?.getTime() ?? 0));
  return (
    <div role="gridcell" aria-label={longDay(day)} className={`calendar-day${outside ? " outside" : ""}${isToday ? " today" : ""}${target.over ? " drop-over" : ""}`} {...target.props}>
      <div className="calendar-num">
        {onPickDay
          ? <button type="button" className="linklike" onClick={() => onPickDay(day)} aria-label={`Add an event on ${day.toLocaleDateString(undefined, { month: "long", day: "numeric" })}`}>{day.getDate()}</button>
          : day.getDate()}
      </div>
      {here.slice(0, 3).map((e) => {
        const t = totals.get(e.id);
        return (
          <Link key={e.id} to={`/events/${e.id}`} className={`calendar-chip${dragging === e.id ? " dragging" : ""}`} {...drag(e)}
            title={`${e.name}${e.location ? ` · ${e.location}` : ""}${t ? ` · ${t.orders} orders` : ""}`}>
            {e.location && <MapPin size={11} aria-hidden />}{e.name}
          </Link>
        );
      })}
      {here.length > 3 && <span className="muted small">+{here.length - 3} more</span>}
    </div>
  );
}
