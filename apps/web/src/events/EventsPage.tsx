import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, MapPin, Plus } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import type { ShopEvent } from "@sbm/schema";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { NO_TOTALS, monthGrid, onDay, totalsByEvent, useEvents, useLinkedOrders, type EventTotals } from "../data/events";
import { money, toDate } from "../lib/format";
import { Filters, PageData } from "../ui/bits";
import { Dialog } from "../ui/Dialog";
import { EventForm } from "./EventForm";

type Show = "upcoming" | "past" | "all";
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Jun 14" or "Jun 14 – 16" or "Jun 30 – Jul 2", with the time for a single-day event. */
export function eventWhen(e: Pick<ShopEvent, "startsAt" | "endsAt">): string {
  const s = toDate(e.startsAt);
  if (!s) return "";
  const end = toDate(e.endsAt);
  const day = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (!end || end.toDateString() === s.toDateString()) return `${day(s)}, ${time(s)}${end ? ` – ${time(end)}` : ""}`;
  return `${day(s)} – ${end.getMonth() === s.getMonth() ? end.getDate() : day(end)}`;
}

export function EventsPage() {
  const { businessId, business, role } = useBusiness();
  const navigate = useNavigate();
  const canEdit = hasRole(role, "staff");
  const eventsState = useEvents(businessId);
  const linked = useLinkedOrders(businessId);
  const [adding, setAdding] = useState<Date | true | null>(null);

  const totals = useMemo(() => (linked.status === "ready" ? totalsByEvent(linked.data) : new Map<string, EventTotals>()), [linked]);
  const data = useMemo(() => (eventsState.status === "ready"
    ? { status: "ready" as const, data: eventsState.data.filter((e) => !e.deletedAt) }
    : eventsState), [eventsState]);

  return (
    <section className="page page-wide">
      <div className="page-head">
        <h1>Events</h1>
        <div className="spacer" />
        {canEdit && <button className="btn btn-primary new-event-head" onClick={() => setAdding(true)}><Plus size={16} aria-hidden /> New event</button>}
      </div>

      <PageData state={data}>
        {(events) => (
          // The calendar on the left, every event in a window on the right (under the calendar on narrow screens), as on Social.
          <div className="events-layout">
            <div className="events-main">
              <Calendar events={events} totals={totals} onPickDay={canEdit ? (d) => setAdding(d) : undefined} />
            </div>
            <div className="events-side">
              {canEdit && <button className="btn btn-primary events-new" onClick={() => setAdding(true)}><Plus size={16} aria-hidden /> New event</button>}
              <EventWindow events={events} totals={totals} currency={business.currency} />
            </div>
          </div>
        )}
      </PageData>

      {adding && (
        <Dialog title="New event" onClose={() => setAdding(null)}>
          <EventForm
            defaultStart={adding instanceof Date ? new Date(adding.getFullYear(), adding.getMonth(), adding.getDate(), 9, 0) : undefined}
            onCancel={() => setAdding(null)}
            onSaved={(id) => navigate(`/events/${id}`)}
          />
        </Dialog>
      )}
    </section>
  );
}

/** The window beside the calendar: every event, soonest first (most recent first for past ones), with what each brought in. */
function EventWindow({ events, totals, currency }: { events: WithId<ShopEvent>[]; totals: Map<string, EventTotals>; currency: string }) {
  const [show, setShow] = useState<Show>("upcoming");
  const now = Date.now();
  const endOf = (e: ShopEvent) => (toDate(e.endsAt) ?? toDate(e.startsAt))?.getTime() ?? 0;
  const startOf = (e: ShopEvent) => toDate(e.startsAt)?.getTime() ?? 0;
  const upcoming = events.filter((e) => endOf(e) >= now).sort((a, b) => startOf(a) - startOf(b));
  const past = events.filter((e) => endOf(e) < now).sort((a, b) => startOf(b) - startOf(a));
  const rows = show === "upcoming" ? upcoming : show === "past" ? past : [...upcoming, ...past];

  return (
    <aside className="card event-window" aria-label="Events">
      <div className="bucket-head"><h2>Events</h2></div>
      <Filters<Show> label="Show" value={show} onChange={setShow} options={[
        { value: "upcoming", label: `Upcoming (${upcoming.length})` }, { value: "past", label: `Past (${past.length})` }, { value: "all", label: `All (${events.length})` },
      ]} />
      {rows.length === 0 ? (
        <p className="muted bucket-empty">
          {events.length === 0 ? "No events yet. Add a craft fair or market, then link orders to it to see what it brought in."
            : show === "upcoming" ? "Nothing coming up." : "No past events yet."}
        </p>
      ) : (
        <ul className="bucket-list">
          {rows.map((e) => {
            const t = totals.get(e.id) ?? NO_TOTALS;
            const isPast = endOf(e) < now;
            return (
              <li key={e.id}>
                <Link to={`/events/${e.id}`} className={`event-card${isPast ? " past" : ""}`}>
                  <strong className="event-card-name">{e.name}</strong>
                  <span className="event-card-when">{eventWhen(e)}</span>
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

function Calendar({ events, totals, onPickDay }: { events: WithId<ShopEvent>[]; totals: Map<string, EventTotals>; onPickDay?: (d: Date) => void }) {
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
        {weeks.flat().map((day) => {
          const here = events.filter((e) => onDay(e, day, toDate)).sort((a, b) => (toDate(a.startsAt)?.getTime() ?? 0) - (toDate(b.startsAt)?.getTime() ?? 0));
          const outside = day.getMonth() !== cursor.month;
          const isToday = day.toDateString() === today.toDateString();
          return (
            <div key={day.toISOString()} role="gridcell" className={`calendar-day${outside ? " outside" : ""}${isToday ? " today" : ""}`}>
              <div className="calendar-num">
                {onPickDay
                  ? <button type="button" className="linklike" onClick={() => onPickDay(day)} aria-label={`Add an event on ${day.toLocaleDateString(undefined, { month: "long", day: "numeric" })}`}>{day.getDate()}</button>
                  : day.getDate()}
              </div>
              {here.slice(0, 3).map((e) => {
                const t = totals.get(e.id);
                return (
                  <Link key={e.id} to={`/events/${e.id}`} className="calendar-chip" title={`${e.name}${e.location ? ` · ${e.location}` : ""}${t ? ` · ${t.orders} orders` : ""}`}>
                    {e.location && <MapPin size={11} aria-hidden />}{e.name}
                  </Link>
                );
              })}
              {here.length > 3 && <span className="muted small">+{here.length - 3} more</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
