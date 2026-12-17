import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import { ALL_STATUSES, STATUS_LABEL, changeOrderStatus, isSynced, type OrderStatus } from "../data/orders";
import { explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";
import { StatusBadge } from "./StatusBadge";

/** Statuses that take a sale out of Money: asked about first. */
const LEAVES_MONEY: OrderStatus[] = ["cancelled", "refunded"];

/**
 * The status pill, which opens a menu of every status when the person may
 * change it. Clicks inside never reach a clickable table row around it.
 */
export function StatusMenu({ order, canEdit }: { order: { id: string; status: OrderStatus; source?: string }; canEdit: boolean }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<OrderStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const synced = isSynced(order);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  if (!canEdit) return <StatusBadge status={order.status} />;

  async function apply(to: OrderStatus) {
    setBusy(true); setError(null);
    try {
      await changeOrderStatus(businessId, user.uid, order.id, to);
      setConfirming(null);
    } catch (e) {
      setError(explain(e, "Couldn't change the status. Try again."));
    } finally {
      setBusy(false);
    }
  }

  function pick(to: OrderStatus) {
    setOpen(false);
    if (to === order.status) return;
    if (LEAVES_MONEY.includes(to)) setConfirming(to);
    else void apply(to);
  }

  return (
    <div className="status-menu" ref={box} onClick={(e) => e.stopPropagation()}>
      <button type="button" className="status-menu-button" aria-haspopup="menu" aria-expanded={open} disabled={busy}
        aria-label={`Status: ${STATUS_LABEL[order.status]}. Change status`} onClick={() => setOpen((v) => !v)}>
        <StatusBadge status={order.status} />
        <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <ul className="status-menu-list" role="menu">
          {ALL_STATUSES.map((s) => (
            <li key={s} role="none">
              <button type="button" role="menuitemradio" aria-checked={s === order.status} onClick={() => pick(s)}>
                <StatusBadge status={s} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="form-error small" role="alert">{error}</p>}
      {confirming && (
        <Dialog title={`Mark as ${STATUS_LABEL[confirming].toLowerCase()}?`} onClose={() => setConfirming(null)}>
          <p>
            This sale will no longer count in Money.
            {!synced && confirming === "cancelled" && " Any stock it took is put back."}
            {synced && " Nothing changes in Square; this order stays as you set it until you choose Follow Square again."}
            {" "}You can change it back at any time.
          </p>
          <div className="dialog-actions">
            <button className="btn" onClick={() => setConfirming(null)} disabled={busy}>Keep as is</button>
            <button className="btn btn-primary" onClick={() => apply(confirming)} disabled={busy}>{busy ? "Saving…" : `Mark as ${STATUS_LABEL[confirming].toLowerCase()}`}</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
