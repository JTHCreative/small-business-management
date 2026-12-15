import { useMemo, useState, type FormEvent } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { PLATFORMS, POST_STATUSES, type Campaign, type SocialPost } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { monthKeyOf, shiftMonth } from "../data/money";
import {
  POST_STATUS_LABEL, addCampaign, dayKey, monthGrid, postsByDay, removePost, savePost, toLocalInput, useCampaigns, usePosts, type PostStatus,
} from "../data/social";
import { shortDateTime, titleCase, toDate } from "../lib/format";
import { Field, Filters, PageData, explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";

type Post = WithId<SocialPost>;
type View = "calendar" | "list";
type Editing = { post?: Post; day?: string } | null;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const monthLabel = (key: string) => { const [y, m] = key.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" }); };

export function SocialPage() {
  const { businessId, role } = useBusiness();
  const posts = usePosts(businessId);
  const campaigns = useCampaigns(businessId);
  const canEdit = hasRole(role, "staff");
  const [view, setView] = useState<View>(() => (window.innerWidth < 760 ? "list" : "calendar"));
  const [month, setMonth] = useState(() => monthKeyOf(new Date()));
  const [editing, setEditing] = useState<Editing>(null);
  const live = useMemo(() => (posts.status === "ready" ? { status: "ready" as const, data: posts.data.filter((p) => !p.deletedAt) } : posts), [posts]);
  const camps = campaigns.status === "ready" ? campaigns.data.filter((c) => !c.deletedAt) : [];

  return (
    <section className="page page-wide">
      <div className="page-head">
        <h1>Social</h1>
        <div className="spacer" />
        {canEdit && <button className="btn btn-primary" onClick={() => setEditing({})}><Plus size={16} aria-hidden /> New post</button>}
      </div>
      <p className="lede">Plan what goes out and when. Posting to Instagram and Facebook from here arrives with the Meta connection.</p>
      <div className="period-bar">
        <div className="segmented" role="radiogroup" aria-label="View">
          <button role="radio" aria-checked={view === "calendar"} className={view === "calendar" ? "on" : ""} onClick={() => setView("calendar")}>Calendar</button>
          <button role="radio" aria-checked={view === "list"} className={view === "list" ? "on" : ""} onClick={() => setView("list")}>By status</button>
        </div>
        {view === "calendar" && (
          <div className="period-nav">
            <button className="icon-btn" onClick={() => setMonth((m) => shiftMonth(m, -1))} aria-label="Previous month"><ChevronLeft size={18} aria-hidden /></button>
            <strong aria-live="polite">{monthLabel(month)}</strong>
            <button className="icon-btn" onClick={() => setMonth((m) => shiftMonth(m, 1))} aria-label="Next month"><ChevronRight size={18} aria-hidden /></button>
          </div>
        )}
      </div>
      <PageData state={live}>
        {(list) => view === "calendar"
          ? <Calendar month={month} posts={list} canEdit={canEdit} onOpen={(post) => setEditing({ post })} onAdd={(day) => setEditing({ day })} />
          : <StatusList posts={list} campaigns={camps} onOpen={(post) => setEditing({ post })} />}
      </PageData>
      {editing && <PostDialog post={editing.post} day={editing.day} campaigns={camps} canEdit={canEdit} onClose={() => setEditing(null)} />}
    </section>
  );
}

function Calendar({ month, posts, canEdit, onOpen, onAdd }: { month: string; posts: Post[]; canEdit: boolean; onOpen(p: Post): void; onAdd(day: string): void }) {
  const weeks = useMemo(() => monthGrid(month), [month]);
  const byDay = useMemo(() => postsByDay(posts), [posts]);
  const today = dayKey(new Date());
  const unscheduled = posts.filter((p) => !p.scheduledFor).length;
  return (
    <>
      <div className="card calendar" role="grid" aria-label="Posts by day">
        <div className="cal-row cal-head" role="row">{WEEKDAYS.map((d) => <span key={d} role="columnheader">{d}</span>)}</div>
        {weeks.map((week) => (
          <div className="cal-row" role="row" key={week[0].key}>
            {week.map((d) => (
              <div key={d.key} role="gridcell" className={`cal-day${d.inMonth ? "" : " out"}${d.key === today ? " today" : ""}`}>
                <div className="cal-date">
                  <span>{d.date.getDate()}</span>
                  {canEdit && <button className="cal-add" onClick={() => onAdd(d.key)} aria-label={`Add a post on ${d.date.toLocaleDateString(undefined, { month: "long", day: "numeric" })}`}><Plus size={14} aria-hidden /></button>}
                </div>
                {(byDay.get(d.key) ?? []).map((p) => (
                  <button key={p.id} className={`cal-post s-${p.status}`} onClick={() => onOpen(p)} title={p.caption}>
                    <span className="cal-platform">{titleCase(p.platform).slice(0, 2)}</span> {p.caption || POST_STATUS_LABEL[p.status]}
                  </button>
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>
      <p className="muted small">
        Solid entries are scheduled or published; outlined ones are ideas and drafts.
        {unscheduled > 0 && ` ${unscheduled} ${unscheduled === 1 ? "post has" : "posts have"} no date yet: see By status.`}
      </p>
    </>
  );
}

function StatusList({ posts, campaigns, onOpen }: { posts: Post[]; campaigns: WithId<Campaign>[]; onOpen(p: Post): void }) {
  const [status, setStatus] = useState<"all" | PostStatus>("all");
  const options = [{ value: "all" as const, label: `All (${posts.length})` },
    ...POST_STATUSES.map((s) => ({ value: s, label: `${POST_STATUS_LABEL[s]} (${posts.filter((p) => p.status === s).length})` }))];
  const rows = posts.filter((p) => status === "all" || p.status === status)
    .sort((a, b) => (toDate(a.scheduledFor)?.getTime() ?? Infinity) - (toDate(b.scheduledFor)?.getTime() ?? Infinity));
  const campaign = (id?: string) => campaigns.find((c) => c.id === id)?.name;
  return (
    <>
      <Filters<"all" | PostStatus> label="Status" value={status} options={options} onChange={setStatus} />
      {rows.length === 0 ? <div className="card empty"><p>{posts.length === 0 ? "No posts planned yet." : "Nothing with this status."}</p></div> : (
        <div className="card table-card">
          <table className="table">
            <thead><tr><th>Post</th><th>Platform</th><th>Status</th><th>When</th><th>Campaign</th></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className="clickable" onClick={() => onOpen(p)}>
                  <td data-label="Name" className="primary"><button className="linklike plain" onClick={(e) => { e.stopPropagation(); onOpen(p); }}>{p.caption ? p.caption.slice(0, 90) : "No caption yet"}</button></td>
                  <td data-label="Platform">{titleCase(p.platform)}</td>
                  <td data-label="Status"><span className={`badge${p.status === "scheduled" ? " badge-action" : ""}`}>{POST_STATUS_LABEL[p.status]}</span></td>
                  <td data-label="When">{shortDateTime(toDate(p.scheduledFor)) || <span className="muted">No date</span>}</td>
                  <td data-label="Campaign">{campaign(p.campaignId) ?? <span className="muted">–</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function PostDialog({ post, day, campaigns, canEdit, onClose }: { post?: Post; day?: string; campaigns: WithId<Campaign>[]; canEdit: boolean; onClose(): void }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const existing = toDate(post?.scheduledFor);
  const [platform, setPlatform] = useState<SocialPost["platform"]>(post?.platform ?? "instagram");
  const [status, setStatus] = useState<PostStatus>(post?.status ?? (day ? "draft" : "idea"));
  const [caption, setCaption] = useState(post?.caption ?? "");
  const [when, setWhen] = useState(existing ? toLocalInput(existing) : day ? `${day}T10:00` : "");
  const [campaignId, setCampaign] = useState(post?.campaignId ?? "");
  const [newCampaign, setNewCampaign] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const date = when ? new Date(when) : undefined;
  const errors = {
    when: date && Number.isNaN(date.getTime()) ? "Choose a date and time" : status === "scheduled" && !date ? "A scheduled post needs a date and time" : null,
    caption: (status === "scheduled" || status === "published") && !caption.trim() ? "Write the caption before scheduling" : null,
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShow(true);
    if (errors.when || errors.caption) return;
    setBusy(true);
    setError(null);
    try {
      const campaign = campaignId === "__new__" ? (newCampaign.trim() ? await addCampaign(businessId, user.uid, newCampaign.trim()) : "") : campaignId;
      await savePost(businessId, user.uid, post?.id ?? null, { platform, status, caption: caption.trim(), scheduledFor: date, campaignId: campaign || undefined, assetIds: post?.assetIds ?? [] });
      onClose();
    } catch (err) { setError(explain(err, "Couldn't save. Try again.")); setBusy(false); }
  }

  if (!canEdit) {
    return (
      <Dialog title={`${titleCase(platform)} post`} onClose={onClose}>
        <p className="row-sub">{POST_STATUS_LABEL[status]}{existing ? ` · ${shortDateTime(existing)}` : ""}</p>
        <p className="prewrap">{caption || "No caption yet."}</p>
      </Dialog>
    );
  }
  if (confirming && post) {
    return (
      <Dialog title="Remove this post?" onClose={onClose}>
        <p>It will be taken off your plan. Nothing is deleted from Instagram or Facebook.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button className="btn" onClick={() => setConfirming(false)} disabled={busy}>Keep it</button>
          <button className="btn btn-primary" disabled={busy} onClick={async () => {
            setBusy(true);
            try { await removePost(businessId, user.uid, post.id); onClose(); } catch (err) { setError(explain(err, "Couldn't remove it. Try again.")); setBusy(false); }
          }}>{busy ? "Removing…" : "Remove post"}</button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title={post ? "Edit post" : "New post"} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <div className="form-grid">
          <Field label="Platform"><select value={platform} onChange={(e) => setPlatform(e.target.value as SocialPost["platform"])}>{PLATFORMS.map((p) => <option key={p} value={p}>{titleCase(p)}</option>)}</select></Field>
          <Field label="Status"><select value={status} onChange={(e) => setStatus(e.target.value as PostStatus)}>{POST_STATUSES.map((s) => <option key={s} value={s}>{POST_STATUS_LABEL[s]}</option>)}</select></Field>
        </div>
        <Field label="Caption" hint={`${caption.length} of 5,000 characters`} error={show ? errors.caption : null}>
          <textarea rows={5} value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={5000} autoFocus />
        </Field>
        <div className="form-grid">
          <Field label="When" hint="Optional for ideas and drafts" error={show ? errors.when : null}><input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
          <Field label="Campaign" hint="Optional">
            <select value={campaignId} onChange={(e) => setCampaign(e.target.value)}>
              <option value="">None</option>
              {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              <option value="__new__">New campaign…</option>
            </select>
          </Field>
        </div>
        {campaignId === "__new__" && <Field label="Campaign name"><input value={newCampaign} onChange={(e) => setNewCampaign(e.target.value)} maxLength={200} /></Field>}
        {status === "scheduled" && <p className="muted small">Scheduling here is a reminder for you. The app does not post it for you yet.</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          {post && <button type="button" className="btn btn-danger" onClick={() => setConfirming(true)} disabled={busy}>Remove</button>}
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Dialog>
  );
}
