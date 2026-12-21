import { useEffect, useLayoutEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { markReturnTo } from "../lib/useSessionState";
import { useParams } from "react-router-dom";
import type { Order } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import { useCustomers } from "../data/clients";
import { syncProvider } from "../data/connections";
import { handBackToSource, nextSteps, saveOrderNotes, setOrderHidden, setOrderStatus, useOrder, useOrderTags, type OrderStatus, type WithId } from "../data/orders";
import { money, shortDateTime, titleCase, toDate } from "../lib/format";
import { BackLink, Field, PageData, explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";
import { ClientPicker } from "./ClientPicker";
import { EventPicker } from "./EventPicker";
import { useEvents } from "../data/events";
import { MergePanel } from "./MergePanel";
import { StatusMenu } from "./StatusMenu";
import { TagEditor } from "./TagEditor";

export function OrderPage() {
  const { orderId = "" } = useParams();
  const { businessId } = useBusiness();
  const { order, lines } = useOrder(businessId, orderId);
  // Open at the top, and have the orders list come back to where it was left.
  useLayoutEffect(() => { window.scrollTo(0, 0); markReturnTo(`orders.${businessId}`); }, [businessId, orderId]);
  return (
    <section className="page">
      <BackLink to="/orders">Orders</BackLink>
      <PageData state={order} missing="This order doesn't exist, or was removed.">
        {(o) => <OrderView order={o} lines={lines.status === "ready" ? lines.data : null} />}
      </PageData>
    </section>
  );
}

function OrderView({ order, lines }: { order: WithId<Order>; lines: { id: string; name: string; quantity: number; unitPrice: number }[] | null }) {
  const user = useUser();
  const { businessId, business, role } = useBusiness();
  const canEdit = hasRole(role, "staff");
  const synced = Boolean(order.source && order.source !== "manual");
  const cur = order.currency || business.currency;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<"ship" | "cancel" | null>(null);
  const customers = useCustomers(businessId);
  const clients = customers.status === "ready" ? customers.data.filter((c) => !c.deletedAt).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const eventsState = useEvents(businessId);
  const events = eventsState.status === "ready" ? eventsState.data.filter((e) => !e.deletedAt) : [];
  const tagsState = useOrderTags(businessId);
  const allTags = tagsState.status === "ready" ? tagsState.data.map((t) => t.name) : [];
  const handSet = [order.statusSetByHand && "status", order.clientSetByHand && "client"].filter(Boolean) as string[];

  async function followSource() {
    setBusy(true);
    setError(null);
    try {
      await handBackToSource(businessId, user.uid, order.id);
      // Fetch it now rather than at the next sale or overnight; a failure here only delays it.
      if (order.source === "square" || order.source === "etsy") await syncProvider(order.source, businessId).catch(() => undefined);
    } catch (e) {
      setError(explain(e, "Couldn't change this order. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function move(to: OrderStatus, shipment?: { carrier?: string; trackingNumber?: string }) {
    setBusy(true);
    setError(null);
    try {
      await setOrderStatus(businessId, user.uid, order.id, to, shipment);
      setAsking(null);
    } catch (e) {
      setError(explain(e, "Couldn't update this order. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function toggleHidden() {
    setBusy(true);
    setError(null);
    try {
      await setOrderHidden(businessId, user.uid, order.id, !order.hidden);
    } catch (e) {
      setError(explain(e, "Couldn't change this order. Try again."));
    } finally {
      setBusy(false);
    }
  }

  function choose(to: OrderStatus) {
    if (to === "shipped") setAsking("ship");
    else if (to === "cancelled") setAsking("cancel");
    else void move(to);
  }

  const steps = canEdit && !synced ? nextSteps(order.status) : [];
  const f = order.fulfilment;

  return (
    <>
      <div className="page-head">
        <h1 className={order.customerName ? "keep-case" : undefined}>{order.customerName || "Walk-up sale"}</h1>
        <StatusMenu order={order} canEdit={canEdit} />
      </div>
      <p className="muted">{titleCase(order.channel)} · {shortDateTime(toDate(order.placedAt))}</p>
      {canEdit && (
        <div className="field-inline">
          <span className="muted">Client</span>
          <ClientPicker order={order} clients={clients} canEdit={canEdit} />
        </div>
      )}
      {(canEdit || order.eventId) && (
        <div className="field-inline">
          <span className="muted">Event</span>
          <EventPicker order={order} events={events} canEdit={canEdit} />
        </div>
      )}
      {(canEdit || !!order.tags?.length) && (
        <div className="field-inline">
          <span className="muted">Tags</span>
          <TagEditor order={order} allTags={allTags} canEdit={canEdit} />
        </div>
      )}

      {order.hidden && (
        <div className="notice hand-set" role="status">
          <span>This order is hidden from the orders list. It still counts in Money.</span>
          {canEdit && <button type="button" className="linklike" onClick={toggleHidden} disabled={busy}>Unhide</button>}
        </div>
      )}
      {(steps.length > 0 || (canEdit && !order.mergedInto)) && (
        <div className="toolbar">
          {steps.map((s) => (
            <button key={s.to} className={`btn${s.primary ? " btn-primary" : ""}`} disabled={busy} onClick={() => choose(s.to)}>{s.label}</button>
          ))}
          {canEdit && !order.mergedInto && (
            <button className="btn" disabled={busy} onClick={toggleHidden}>
              {order.hidden ? <><Eye size={16} aria-hidden /> Unhide order</> : <><EyeOff size={16} aria-hidden /> Hide order</>}
            </button>
          )}
        </div>
      )}
      {synced && (
        <div className="notice hand-set">
          <span>
            This order came from {titleCase(order.source!)} and updates from there automatically
            {handSet.length ? `, except the ${handSet.join(" and ")}, which you set by hand.` : "."}
          </span>
          {handSet.length > 0 && canEdit && (
            <button type="button" className="linklike" onClick={followSource} disabled={busy}>Follow {titleCase(order.source!)} again</button>
          )}
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <MergePanel order={order} canEdit={canEdit} />

      <div className="card table-card">
        <table className="table table-plain">
          <thead><tr><th>Item</th><th className="right">Qty</th><th className="right">Each</th><th className="right">Amount</th></tr></thead>
          <tbody>
            {lines === null && <tr><td colSpan={4} className="muted">Loading items…</td></tr>}
            {lines?.length === 0 && <tr><td colSpan={4} className="muted">No items recorded.</td></tr>}
            {lines?.map((l) => (
              <tr key={l.id}>
                <td>{l.name}</td>
                <td className="right num">{l.quantity}</td>
                <td className="right num">{money(l.unitPrice, cur)}</td>
                <td className="right num">{money(l.unitPrice * l.quantity, cur)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {order.subtotal !== undefined && <tr><td colSpan={3}>Subtotal</td><td className="right num">{money(order.subtotal, cur)}</td></tr>}
            {!!order.discount && <tr><td colSpan={3}>Discount</td><td className="right num">−{money(order.discount, cur)}</td></tr>}
            {!!order.shipping && <tr><td colSpan={3}>Shipping</td><td className="right num">{money(order.shipping, cur)}</td></tr>}
            {!!order.tax && <tr><td colSpan={3}>Tax</td><td className="right num">{money(order.tax, cur)}</td></tr>}
            <tr className="total"><td colSpan={3}>Total</td><td className="right num">{money(order.total, cur)}</td></tr>
            {!!order.fees && <tr className="muted"><td colSpan={3}>Platform fees (taken from your payout)</td><td className="right num">{money(order.fees, cur)}</td></tr>}
          </tfoot>
        </table>
      </div>

      {f && (f.carrier || f.trackingNumber || f.shippedAt) && (
        <div className="card">
          <h2>Shipment</h2>
          <p>{[f.carrier, f.trackingNumber].filter(Boolean).join(" · ") || "No tracking recorded"}</p>
          {f.shippedAt ? <p className="muted small">Shipped {shortDateTime(toDate(f.shippedAt))}</p> : null}
        </div>
      )}

      <Notes order={order} canEdit={canEdit} />

      {asking === "ship" && <ShipDialog busy={busy} onClose={() => setAsking(null)} onConfirm={(s) => move("shipped", s)} />}
      {asking === "cancel" && (
        <Dialog title="Cancel this order?" onClose={() => setAsking(null)}>
          <p>Any stock this order took will be put back, and the sale leaves Money. You can change the status back later.</p>
          <div className="dialog-actions">
            <button className="btn" onClick={() => setAsking(null)} disabled={busy}>Keep order</button>
            <button className="btn btn-primary" onClick={() => move("cancelled")} disabled={busy}>{busy ? "Cancelling…" : "Cancel order"}</button>
          </div>
        </Dialog>
      )}
    </>
  );
}

function ShipDialog({ busy, onClose, onConfirm }: { busy: boolean; onClose(): void; onConfirm(s: { carrier?: string; trackingNumber?: string }): void }) {
  const [carrier, setCarrier] = useState("");
  const [trackingNumber, setTracking] = useState("");
  const submit = (e: FormEvent) => { e.preventDefault(); onConfirm({ carrier: carrier.trim(), trackingNumber: trackingNumber.trim() }); };
  return (
    <Dialog title="Mark as shipped" onClose={onClose}>
      <form onSubmit={submit} className="form">
        <Field label="Carrier" hint="Optional"><input value={carrier} onChange={(e) => setCarrier(e.target.value)} placeholder="USPS" /></Field>
        <Field label="Tracking number" hint="Optional"><input value={trackingNumber} onChange={(e) => setTracking(e.target.value)} /></Field>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Not yet</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Mark as shipped"}</button>
        </div>
      </form>
    </Dialog>
  );
}

function Notes({ order, canEdit }: { order: WithId<Order>; canEdit: boolean }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const saved = order.notes ?? "";
  const [text, setText] = useState(saved);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  // Pick up a change made elsewhere, unless this person is mid-edit.
  useEffect(() => { setText((cur) => (state === "idle" || state === "saved" ? saved : cur)); }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!canEdit && !saved) return null;
  async function save() {
    setState("saving");
    try { await saveOrderNotes(businessId, user.uid, order.id, text.trim()); setState("saved"); }
    catch { setState("error"); }
  }
  return (
    <div className="card">
      <h2>Notes</h2>
      {canEdit ? (
        <>
          <textarea rows={3} maxLength={5000} value={text} aria-label="Order notes" placeholder="Only your team sees these."
            onChange={(e) => { setText(e.target.value); setState("idle"); }} />
          <div className="toolbar">
            <button className="btn" onClick={save} disabled={state === "saving" || text.trim() === saved}>{state === "saving" ? "Saving…" : "Save notes"}</button>
            {state === "saved" && <span className="muted small" role="status">Saved</span>}
            {state === "error" && <span className="form-error" role="alert">Couldn't save. Try again.</span>}
          </div>
        </>
      ) : <p className="prewrap">{saved}</p>}
    </div>
  );
}
