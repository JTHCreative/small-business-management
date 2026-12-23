import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CircleAlert, CircleCheck, Eye, RefreshCw } from "lucide-react";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import {
  PROVIDER_NAME, connectProvider, connectionFailure, disconnectProvider, returnMessage, syncProvider, useConnection, useSyncRuns, type Provider,
} from "../data/connections";
import { shortDateTime, toDate } from "../lib/format";
import { Dialog } from "../ui/Dialog";
import { InfoTip } from "../ui/InfoTip";

const COUNT_WORDS: Record<string, [string, string]> = {
  products: ["product", "products"], variants: ["variant", "variants"], stock: ["stock count", "stock counts"],
  orders: ["order", "orders"], customers: ["client", "clients"], archived: ["archived", "archived"],
  inPerson: ["in-person copy", "in-person copies"], autoMerged: ["merged as a duplicate", "merged as duplicates"],
  suggested: ["possible duplicate", "possible duplicates"], previewed: ["order looked at", "orders looked at"],
};

export function summary(counts: Record<string, number> | undefined): string {
  if (!counts) return "";
  return Object.entries(COUNT_WORDS).filter(([k]) => counts[k]).map(([k, [one, many]]) => `${counts[k]} ${counts[k] === 1 ? one : many}`).join(", ") || "nothing new";
}

/** What each connection brings in, shown on its card. */
const DESCRIPTION: Record<Provider, string> = {
  square: "Items and variations, stock counts, clients and sales.",
  etsy: "Your Etsy orders, with Etsy's fees, kept up to date.",
};
/** How each connection behaves, behind the "i" beside its name. */
const DETAILS: Record<Provider, string[]> = {
  square: ["Read-only: this app never changes anything in Square.", "Sales appear in Orders and Money; card fees are recorded as fees."],
  etsy: ["Read-only: this app never changes anything on Etsy.", "Etsy's copies of sales made in person through Square are merged into the Square sale, so nothing counts twice."],
};

/**
 * The return trip's message, kept for this visit. The page tidies the address
 * straight away and can be drawn afresh while the business loads; without
 * this the message would be lost on that second drawing.
 */
let lastReturn: { message: NonNullable<ReturnType<typeof returnMessage>>; at: number } | null = null;

function takeReturn(params: URLSearchParams) {
  const fresh = returnMessage(params.get("square"), "square") ?? returnMessage(params.get("etsy"), "etsy");
  if (fresh) lastReturn = { message: fresh, at: Date.now() };
  return fresh ?? (lastReturn && Date.now() - lastReturn.at < 30_000 ? lastReturn.message : null);
}

export function ConnectionsPage() {
  const [params, setParams] = useSearchParams();
  const [returned] = useState(() => takeReturn(params));
  const { businessId } = useBusiness();
  const runs = useSyncRuns(businessId);

  // The platform's return trip leaves ?square=… or ?etsy=… in the address; tidy it once read.
  useEffect(() => { if (params.has("square") || params.has("etsy")) setParams({}, { replace: true }); }, [params, setParams]);

  return (
    <section className="page">
      <h1>Connections</h1>
      <p className="lede">Bring in sales, products and stock from the platforms you already use.</p>
      {returned && <p className={returned.ok ? "notice" : "form-error"} role="status">{returned.text}</p>}

      <ProviderCard provider="square" />
      <ProviderCard provider="etsy" />

      {runs.status === "ready" && runs.data.length > 0 && (
        <div className="card connection-card">
          <h2>Recent syncs</h2>
          <ul className="sync-runs">
            {runs.data.map((r) => (
              <li key={r.id}>
                <span className={r.status === "failed" ? "status status-critical" : "row-sub"}>
                  {shortDateTime(toDate(r.startedAt))} · {PROVIDER_NAME[r.provider as Provider] ?? r.provider} · {r.status === "running" ? "running" : r.status === "failed" ? "failed" : summary(r.counts)}
                </span>
                {r.status === "failed" && r.errors?.[0] && <span className="row-sub"> — {r.errors[0]}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card connection-card">
        <div className="connection-head"><h2>Instagram and Facebook</h2><span className="badge">Later</span></div>
        <p className="row-sub">Posts and how they performed, linked to your Social calendar.</p>
      </div>
    </section>
  );
}

function ProviderCard({ provider }: { provider: Provider }) {
  const { businessId, role } = useBusiness();
  const name = PROVIDER_NAME[provider];
  const state = useConnection(businessId, provider);
  const runs = useSyncRuns(businessId);
  const [busy, setBusy] = useState<"connect" | "sync" | "disconnect" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const isOwner = hasRole(role, "owner");
  const canSync = hasRole(role, "staff");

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

  const c = state.status === "ready" ? state.data : null;
  const connected = c && c.status !== "disconnected";
  const lastSync = toDate(c?.lastSyncAt);
  const running = runs.status === "ready" && runs.data.some((r) => r.provider === provider && r.status === "running");
  const previewing = provider === "etsy" && connected && c?.mode !== "import";

  return (
    <div className="card connection-card">
      <div className="connection-head">
        <span className="panel-head">
          <h2>{name}</h2>
          <InfoTip label={`About the ${name} connection`}>
            <ul className="tip-list">{DETAILS[provider].map((d) => <li key={d}>{d}</li>)}</ul>
          </InfoTip>
        </span>
        {state.status === "loading" ? <span className="row-sub">Loading…</span>
          : !connected ? <span className="badge">Not connected</span>
          : c!.status === "connected" && previewing ? <span className="status"><Eye size={14} aria-hidden /> Looking first</span>
          : c!.status === "connected" ? <span className="status status-ok"><CircleCheck size={14} aria-hidden /> Connected</span>
          : <span className="status status-critical"><CircleAlert size={14} aria-hidden /> {c!.status === "expired" ? "Needs reconnecting" : "Sync problem"}</span>}
      </div>
      <p className="row-sub">{DESCRIPTION[provider]}</p>
      {previewing && (
        <p className="notice">
          Nothing is imported yet. The app has looked at how your recent Etsy orders were paid and delivered, so the ones sold in person
          through Square can be recognised. Importing starts once that rule is agreed with you.
        </p>
      )}
      {connected && (
        <dl className="connection-facts">
          {c!.accountLabel && <><dt>{provider === "etsy" ? "Shop" : "Account"}</dt><dd>{c!.accountLabel}</dd></>}
          <dt>Last sync</dt><dd>{running ? "Syncing now…" : lastSync ? shortDateTime(lastSync) : "Not yet"}</dd>
        </dl>
      )}
      {connected && c!.lastError && <p className="form-error" role="alert">{c!.lastError}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
      <div className="chip-row">
        {isOwner && (!connected || c!.status === "expired") && (
          <button className="btn btn-primary" disabled={busy !== null} onClick={() => act("connect", () => connectProvider(provider, businessId))}>
            {busy === "connect" ? `Opening ${name}…` : connected ? `Reconnect ${name}` : `Connect ${name}`}
          </button>
        )}
        {connected && c!.status !== "expired" && canSync && (
          <button className="btn" disabled={busy !== null || running} onClick={() => act("sync", () => syncProvider(provider, businessId), "Sync started. Changes appear here within a minute.")}>
            <RefreshCw size={16} aria-hidden /> {busy === "sync" ? "Starting…" : "Sync now"}
          </button>
        )}
        {connected && isOwner && (
          <button className="btn btn-danger" disabled={busy !== null} onClick={() => setConfirming(true)}>Disconnect</button>
        )}
      </div>
      {!isOwner && !connected && <p className="row-sub">An owner can connect {name}.</p>}

      {confirming && (
        <Dialog title={`Disconnect ${name}?`} onClose={() => setConfirming(false)}>
          <p>
            The app stops receiving new {provider === "etsy" ? "orders" : "sales and stock changes"} from {name}. Everything already brought in stays,
            and you can connect again at any time.
            {provider === "etsy" && " To remove the app's access on Etsy's side too, go to your Etsy account settings, Apps."}
          </p>
          <div className="chip-row">
            <button className="btn btn-danger" disabled={busy !== null} onClick={async () => { await act("disconnect", () => disconnectProvider(provider, businessId), `${name} is disconnected.`); setConfirming(false); }}>
              {busy === "disconnect" ? "Disconnecting…" : "Disconnect"}
            </button>
            <button className="btn" onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
