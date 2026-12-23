import { useMemo, useState } from "react";
import { MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useUser } from "../auth/AuthProvider";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import { deleteEvent, eventTotals, useEvent, useEventOrders } from "../data/events";
import { money, shortDate, titleCase, toDate } from "../lib/format";
import { StatusBadge } from "../orders/StatusBadge";
import { BackLink, Linked, PageData, explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";
import { EventForm } from "./EventForm";
import { eventWhen } from "./EventsPage";

export function EventPage() {
  const { eventId = "" } = useParams();
  const user = useUser();
  const { businessId, business, role } = useBusiness();
  const navigate = useNavigate();
  const event = useEvent(businessId, eventId);
  const orders = useEventOrders(businessId, eventId);
  const canEdit = hasRole(role, "staff");
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const totals = useMemo(() => (orders.status === "ready" ? eventTotals(orders.data) : null), [orders]);
  const shown = orders.status === "ready" ? orders.data.filter((o) => !o.deletedAt && !o.mergedInto) : [];

  async function remove() {
    setBusy(true); setError(null);
    try { await deleteEvent(businessId, user.uid, eventId); navigate("/events", { replace: true }); }
    catch (e) { setError(explain(e, "Couldn't delete this event.")); setBusy(false); }
  }

  return (
    <section className="page page-wide">
      <BackLink to="/events">Events</BackLink>
      <PageData state={event} missing="That event no longer exists.">
        {(e) => (
          <>
            <div className="page-head">
              <h1 className="keep-case">{e.name}</h1>
              <div className="spacer" />
              {canEdit && <button className="btn" onClick={() => setEditing(true)}><Pencil size={15} aria-hidden /> Edit</button>}
              {hasRole(role, "owner") && <button className="btn" onClick={() => setDeleting(true)}><Trash2 size={15} aria-hidden /> Delete</button>}
            </div>
            <p className="muted">{eventWhen(e)}{e.location && <> · <MapPin size={13} aria-hidden /> {e.location}</>}</p>
            {e.notes && <div className="card"><p className="event-notes"><Linked text={e.notes} /></p></div>}

            <div className="stat-row">
              <div className="card stat"><span className="muted">Orders</span><strong>{totals?.orders ?? "…"}</strong></div>
              <div className="card stat"><span className="muted">Revenue</span><strong>{totals ? money(totals.revenue, business.currency) : "…"}</strong><span className="muted small">Paid orders only</span></div>
            </div>

            <div className="page-head">
              <h2>Orders at this event</h2>
              <div className="spacer" />
              {canEdit && <Link to={`/orders/new?event=${e.id}`} className="btn"><Plus size={15} aria-hidden /> New order</Link>}
            </div>
            <PageData state={orders}>
              {() => shown.length === 0 ? (
                <div className="card empty"><p>No orders linked yet. Open an order and choose this event, or add one here.</p></div>
              ) : (
                <div className="card table-card">
                  <table className="table">
                    <thead><tr><th>Date</th><th>Client</th><th>Channel</th><th>Status</th><th className="right">Total</th></tr></thead>
                    <tbody>
                      {shown.map((o) => (
                        <tr key={o.id} className="clickable" onClick={() => navigate(`/orders/${o.id}`)}>
                          <td data-label="Date" className="primary"><Link to={`/orders/${o.id}`} onClick={(ev) => ev.stopPropagation()}>{shortDate(toDate(o.placedAt))}</Link></td>
                          <td data-label="Client">{o.customerName || "Walk-up sale"}</td>
                          <td data-label="Channel">{titleCase(o.channel)}</td>
                          <td data-label="Status"><StatusBadge status={o.status} /></td>
                          <td data-label="Total" className="right num">{money(o.total, o.currency || business.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </PageData>

            {editing && (
              <Dialog title="Edit event" onClose={() => setEditing(false)}>
                <EventForm event={e} onCancel={() => setEditing(false)} onSaved={() => setEditing(false)} />
              </Dialog>
            )}
            {deleting && (
              <Dialog title="Delete this event?" onClose={() => setDeleting(false)}>
                <p>“{e.name}” will be removed. Its orders stay, but are no longer linked to an event.</p>
                {error && <p className="form-error" role="alert">{error}</p>}
                <div className="dialog-actions">
                  <button className="btn" onClick={() => setDeleting(false)} disabled={busy}>Keep it</button>
                  <button className="btn btn-primary" onClick={remove} disabled={busy}>{busy ? "Deleting…" : "Delete event"}</button>
                </div>
              </Dialog>
            )}
          </>
        )}
      </PageData>
    </section>
  );
}
