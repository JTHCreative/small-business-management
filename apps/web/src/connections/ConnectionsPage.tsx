import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CircleAlert, CircleCheck, RefreshCw } from "lucide-react";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import {
  connectionFailure, connectSquare, disconnectSquare, returnMessage, syncSquare, useConnection, useSyncRuns,
} from "../data/connections";
import { shortDateTime, toDate } from "../lib/format";
import { Dialog } from "../ui/Dialog";

const COUNT_WORDS: Record<string, [string, string]> = {
  products: ["product", "products"], variants: ["variant", "variants"], stock: ["stock count", "stock counts"],
  orders: ["order", "orders"], customers: ["client", "clients"], archived: ["archived", "archived"],
};

export function summary(counts: Record<string, number> | undefined): string {
  if (!counts) return "";
  return Object.entries(COUNT_WORDS).filter(([k]) => counts[k]).map(([k, [one, many]]) => `${counts[k]} ${counts[k] === 1 ? one : many}`).join(", ") || "nothing new";
}

export function ConnectionsPage() {
  const { businessId, role } = useBusiness();
  const [params, setParams] = useSearchParams();
  const [returned] = useState(() => returnMessage(params.get("square")));
  const square = useConnection(businessId, "square");
  const runs = useSyncRuns(businessId);
  const [busy, setBusy] = useState<"connect" | "sync" | "disconnect" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const isOwner = hasRole(role, "owner");
  const canSync = hasRole(role, "staff");

  // Square's return trip leaves ?square=… in the address; tidy it once read.
  useEffect(() => { if (params.has("square")) setParams({}, { replace: true }); }, [params, setParams]);

  async function act(kind: "connect" | "sync" | "disconnect", work: () => Promise<void>, done?: string) {
    setBusy(kind); setError(null); setNotice(null);
    try {
      await work();
      if (done) setNotice(done);
    } catch (e) {
      setError(connectionFailure(e));
    } finally {
      if (kind !== "connect") setBusy(null); // connecting leaves the page
    }
  }

  const c = square.status === "ready" ? square.data : null;
  const connected = c && c.status !== "disconnected";
  const lastSync = toDate(c?.lastSyncAt);
  const running = runs.status === "ready" && runs.data.some((r) => r.status === "running");

  return (
    <section className="page">
      <h1>Connections</h1>
      <p className="lede">Bring in sales, products and stock from the platforms you already use.</p>
      {returned && <p className={returned.ok ? "notice" : "form-error"} role="status">{returned.text}</p>}

      <div className="card connection-card">
        <div className="connection-head">
          <h2>Square</h2>
          {square.status === "loading" ? <span className="row-sub">Loading…</span>
            : !connected ? <span className="badge">Not connected</span>
            : c!.status === "connected" ? <span className="status status-ok"><CircleCheck size={14} aria-hidden /> Connected</span>
            : <span className="status status-critical"><CircleAlert size={14} aria-hidden /> {c!.status === "expired" ? "Needs reconnecting" : "Sync problem"}</span>}
        </div>
        <p className="row-sub">
          Items and variations, stock counts, clients and sales. Read-only: this app never changes anything in Square.
          Sales appear in Orders and Money; card fees are recorded as fees.
        </p>
        {connected && (
          <dl className="connection-facts">
            {c!.accountLabel && <><dt>Account</dt><dd>{c!.accountLabel}</dd></>}
            <dt>Last sync</dt><dd>{running ? "Syncing now…" : lastSync ? shortDateTime(lastSync) : "Not yet"}</dd>
          </dl>
        )}
        {connected && c!.lastError && <p className="form-error" role="alert">{c!.lastError}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {notice && <p className="notice" role="status">{notice}</p>}
        <div className="chip-row">
          {isOwner && (!connected || c!.status === "expired") && (
            <button className="btn btn-primary" disabled={busy !== null} onClick={() => act("connect", () => connectSquare(businessId))}>
              {busy === "connect" ? "Opening Square…" : connected ? "Reconnect Square" : "Connect Square"}
            </button>
          )}
          {connected && c!.status !== "expired" && canSync && (
            <button className="btn" disabled={busy !== null || running} onClick={() => act("sync", () => syncSquare(businessId), "Sync started. Changes appear here within a minute.")}>
              <RefreshCw size={16} aria-hidden /> {busy === "sync" ? "Starting…" : "Sync now"}
            </button>
          )}
          {connected && isOwner && (
            <button className="btn btn-danger" disabled={busy !== null} onClick={() => setConfirming(true)}>Disconnect</button>
          )}
        </div>
        {!isOwner && !connected && <p className="row-sub">An owner can connect Square.</p>}
      </div>

      {runs.status === "ready" && runs.data.length > 0 && (
        <div className="card connection-card">
          <h2>Recent syncs</h2>
          <ul className="sync-runs">
            {runs.data.map((r) => (
              <li key={r.id}>
                <span className={r.status === "failed" ? "status status-critical" : "row-sub"}>
                  {shortDateTime(toDate(r.startedAt))} · {r.status === "running" ? "running" : r.status === "failed" ? "failed" : summary(r.counts)}
                </span>
                {r.status === "failed" && r.errors?.[0] && <span className="row-sub"> — {r.errors[0]}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card connection-card">
        <div className="connection-head"><h2>Etsy</h2><span className="badge">Coming next</span></div>
        <p className="row-sub">Listings, orders and Etsy's fees. Needs an Etsy developer app first.</p>
      </div>
      <div className="card connection-card">
        <div className="connection-head"><h2>Instagram and Facebook</h2><span className="badge">Later</span></div>
        <p className="row-sub">Posts and how they performed, linked to your Social calendar.</p>
      </div>

      {confirming && (
        <Dialog title="Disconnect Square?" onClose={() => setConfirming(false)}>
          <p>The app stops receiving new sales and stock changes from Square. Everything already brought in stays, and you can connect again at any time.</p>
          <div className="chip-row">
            <button className="btn btn-danger" disabled={busy !== null} onClick={async () => { await act("disconnect", () => disconnectSquare(businessId), "Square is disconnected."); setConfirming(false); }}>
              {busy === "disconnect" ? "Disconnecting…" : "Disconnect"}
            </button>
            <button className="btn" onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
