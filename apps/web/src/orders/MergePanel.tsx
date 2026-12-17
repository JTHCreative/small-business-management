import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { GitMerge } from "lucide-react";
import type { Order } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { dismissDuplicate, mergeOrders, rankOf, unmergeOrder, useOrder, useOrdersNear } from "../data/orders";
import { money, shortDateTime, titleCase, toDate } from "../lib/format";
import { explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";

type O = WithId<Order>;
const label = (o: Pick<O, "channel" | "placedAt" | "customerName">) => `${titleCase(o.channel)} · ${shortDateTime(toDate(o.placedAt))} · ${o.customerName || "Walk-up sale"}`;

/** Merging on an order's page: what it is merged with, suggestions, and the merge dialog. */
export function MergePanel({ order, canEdit }: { order: O; canEdit: boolean }) {
  const user = useUser();
  const { businessId, business } = useBusiness();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const cur = order.currency || business.currency;

  async function run(work: () => Promise<void>) {
    setBusy(true); setError(null);
    try { await work(); } catch (e) { setError(explain(e, "Couldn't change this order. Try again.")); } finally { setBusy(false); }
  }

  return (
    <>
      {order.mergedInto && (
        <div className="notice hand-set">
          <span>
            <GitMerge size={14} aria-hidden /> {order.mergeKind === "auto" ? "Merged automatically" : "Merged"} into <OrderLink id={order.mergedInto} />.
            This copy no longer counts as a sale in Money{order.fees ? "; its own fee still does" : ""}.
          </span>
          {canEdit && <button type="button" className="linklike" disabled={busy} onClick={() => run(() => unmergeOrder(businessId, user.uid, order.id))}>Unmerge</button>}
        </div>
      )}
      {!!order.mergedFrom?.length && (
        <div className="notice">
          <GitMerge size={14} aria-hidden /> Also recorded as:
          <ul className="merged-list">
            {order.mergedFrom.map((id) => (
              <li key={id} className="hand-set">
                <OrderLink id={id} />
                {canEdit && <button type="button" className="linklike" disabled={busy} onClick={() => run(() => unmergeOrder(businessId, user.uid, id))}>Unmerge</button>}
              </li>
            ))}
          </ul>
          <span className="muted small">Only this order counts as the sale.</span>
        </div>
      )}
      {order.possibleDuplicateOf && !order.mergedInto && <Suggestion order={order} canEdit={canEdit} busy={busy} run={run} />}
      {canEdit && !order.mergedInto && (
        <button type="button" className="btn" disabled={busy} onClick={() => setChoosing(true)}><GitMerge size={16} aria-hidden /> Merge with another order…</button>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      {choosing && <MergeDialog order={order} currency={cur} onClose={() => setChoosing(false)} />}
    </>
  );
}

function Suggestion({ order, canEdit, busy, run }: { order: O; canEdit: boolean; busy: boolean; run(w: () => Promise<void>): void }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const other = useOrder(businessId, order.possibleDuplicateOf!).order;
  const o = other.status === "ready" ? other.data : null;
  if (!o) return null;
  const [main, copy] = rankOf(o) >= rankOf(order) ? [o, order] : [order, o];
  return (
    <div className="notice hand-set" role="status">
      <span>This might be the same sale as <OrderLink id={o.id} />: same amount, close in time.</span>
      {canEdit && (
        <>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => run(() => mergeOrders(businessId, user.uid, main.id, copy.id))}>Merge</button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => run(() => dismissDuplicate(businessId, user.uid, order.id, o.id))}>Not the same</button>
        </>
      )}
    </div>
  );
}

function OrderLink({ id }: { id: string }) {
  const { businessId, business } = useBusiness();
  const state = useOrder(businessId, id).order;
  const o = state.status === "ready" ? state.data : null;
  return <Link to={`/orders/${id}`}>{o ? `${label(o)} · ${money(o.total, o.currency || business.currency)}` : "another order"}</Link>;
}

function MergeDialog({ order, currency, onClose }: { order: O; currency: string; onClose(): void }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const near = useOrdersNear(businessId, toDate(order.placedAt));
  const [picked, setPicked] = useState<string | null>(null);
  const [mainId, setMainId] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const when = toDate(order.placedAt)?.getTime() ?? 0;

  const candidates = useMemo(() => {
    if (near.status !== "ready") return [];
    const term = filter.trim().toLowerCase();
    return near.data
      .filter((o) => o.id !== order.id && !o.mergedInto && !o.deletedAt)
      .filter((o) => !term || `${o.customerName ?? ""} ${o.channel} ${(o.total / 100).toFixed(2)}`.toLowerCase().includes(term))
      .sort((a, b) => Number(b.total === order.total) - Number(a.total === order.total)
        || Math.abs((toDate(a.placedAt)?.getTime() ?? 0) - when) - Math.abs((toDate(b.placedAt)?.getTime() ?? 0) - when))
      .slice(0, 40);
  }, [near, filter, order.id, order.total, when]);
  const other = candidates.find((o) => o.id === picked);

  function pick(o: O) {
    setPicked(o.id);
    setMainId(rankOf(o) > rankOf(order) ? o.id : order.id);
  }

  async function confirm() {
    if (!other || !mainId) return;
    setBusy(true); setError(null);
    try {
      await mergeOrders(businessId, user.uid, mainId, mainId === order.id ? other.id : order.id);
      onClose();
    } catch (e) {
      setError(explain(e, "Couldn't merge. Try again."));
      setBusy(false);
    }
  }

  return (
    <Dialog title="Merge with another order" onClose={onClose}>
      <p className="muted">Pick the order that is the same sale as this one ({money(order.total, currency)}). Orders with the same amount come first.</p>
      <label className="search"><input type="search" placeholder="Filter by client, channel or amount" aria-label="Filter orders" value={filter} onChange={(e) => setFilter(e.target.value)} /></label>
      <div className="merge-candidates" role="radiogroup" aria-label="Orders to merge with">
        {near.status === "loading" && <p className="muted">Loading…</p>}
        {near.status === "ready" && candidates.length === 0 && <p className="muted">No other orders within a week of this one.</p>}
        {candidates.map((o) => (
          <label key={o.id} className={`merge-candidate${o.total === order.total ? " same-total" : ""}`}>
            <input type="radio" name="merge-with" checked={picked === o.id} onChange={() => pick(o)} />
            <span>{label(o)}</span>
            <span className="num">{money(o.total, o.currency || currency)}</span>
          </label>
        ))}
      </div>
      {other && (
        <fieldset className="merge-main">
          <legend>Which one counts as the sale?</legend>
          {[order, other].map((o) => (
            <label key={o.id}><input type="radio" name="merge-main" checked={mainId === o.id} onChange={() => setMainId(o.id)} /> {label(o)}</label>
          ))}
          <p className="muted small">The other stays, marked as a copy: it stops counting as a sale in Money, but any fee on it still counts. Stock is not changed. You can unmerge at any time.</p>
        </fieldset>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={!other || busy} onClick={confirm}>{busy ? "Merging…" : "Merge"}</button>
      </div>
    </Dialog>
  );
}
