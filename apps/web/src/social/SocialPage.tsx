import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { DragId, TOUCH_ONLY, TouchOver, dragProps, useDropTarget, useTouchDrag, type Drag as DragOf } from "../ui/dragDrop";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { PLATFORMS, POST_STATUSES, type Campaign, type SocialPost } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { monthKeyOf, shiftMonth } from "../data/money";
import {
  POST_STATUS_LABEL, addCampaign, atTime, dayKey, dropOnDay, monthGrid, movePost, postsByDay, removePost, savePost, toLocalInput, useCampaigns, usePosts, type CalendarDay, type PostStatus,
} from "../data/social";
import { shortDateTime, titleCase, toDate } from "../lib/format";
import { Field, Filters, PageData, explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";
import { InfoTip } from "../ui/InfoTip";
import { Select } from "../ui/Select";

type Post = WithId<SocialPost>;
type View = "calendar" | "list";
type Drag = DragOf<Post>;
type Editing = { post?: Post; day?: string; status?: PostStatus } | null;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const monthLabel = (key: string) => { const [y, m] = key.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" }); };
/** Enter or Space on a focused post opens it, as they would on a button. */
const openOnKey = (open: () => void) => (e: { key: string; preventDefault(): void; target: unknown; currentTarget: unknown }) => {
  if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); open(); }
};
export function SocialPage() {
  const user = useUser();
  const { businessId, role } = useBusiness();
  const posts = usePosts(businessId);
  const campaigns = useCampaigns(businessId);
  const canEdit = hasRole(role, "staff");
  const [view, setView] = useState<View>(() => (window.innerWidth < 760 ? "list" : "calendar"));
  const [month, setMonth] = useState(() => monthKeyOf(new Date()));
  const [editing, setEditing] = useState<Editing>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [picking, setPicking] = useState<{ post: Post; day: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const live = useMemo(() => (posts.status === "ready" ? { status: "ready" as const, data: posts.data.filter((p) => !p.deletedAt) } : posts), [posts]);
  const camps = campaigns.status === "ready" ? campaigns.data.filter((c) => !c.deletedAt) : [];
  const list = live.status === "ready" ? live.data : [];
  const find = (id: string) => list.find((p) => p.id === id);

  const [touchOver, setTouchOver] = useState<string | null>(null);
  const touchDrag = useTouchDrag<Post>(canEdit, {
    onStart: setDragging,
    onOver: setTouchOver,
    onDrop: (id, key) => {
      const [kind, value] = key.split(":");
      if (kind === "day") toDay(id, value);
      else if (kind === "status") toStatus(id, value as PostStatus);
      else if (kind === "bucket") toBucket(id);
    },
    onEnd: () => { setDragging(null); setTouchOver(null); },
  }, (p) => p.caption || `${titleCase(p.platform)} post`);
  const drag: Drag = dragProps<Post>(canEdit, touchDrag, setDragging);

  async function move(id: string, patch: Parameters<typeof movePost>[3]) {
    setError(null);
    try { await movePost(businessId, user.uid, id, patch); } catch (err) { setError(explain(err, "Couldn't move that post. Try again.")); }
  }
  function toDay(id: string, day: string) {
    const p = find(id);
    if (!p) return;
    const at = toDate(p.scheduledFor);
    if (at && dayKey(at) === day) return;
    // A post with no time yet asks for one; a dated post keeps its time of day.
    if (!at) { setPicking({ post: p, day }); return; }
    move(id, { scheduledFor: dropOnDay(day, at) });
  }
  /** Back into the bucket: the post loses its date. A scheduled post can't be undated, so it becomes a draft. */
  function toBucket(id: string) {
    const p = find(id);
    if (!p?.scheduledFor) return;
    move(id, { scheduledFor: null, ...(p.status === "scheduled" ? { status: "draft" as const } : {}) });
  }
  function toStatus(id: string, status: PostStatus) {
    const p = find(id);
    if (!p || p.status === status) return;
    // Scheduling needs a date and a caption; ask for whichever is missing instead of guessing.
    if (status === "scheduled" && (!p.scheduledFor || !p.caption.trim())) { setEditing({ post: p, status }); return; }
    move(id, { status });
  }

  return (
    <TouchOver.Provider value={touchOver}>
    <DragId.Provider value={dragging}>
    <section className="page page-wide">
      <div className="page-head">
        <h1>Social</h1>
        <div className="spacer" />
        {canEdit && <button className="btn btn-primary new-post-head" onClick={() => setEditing({})}><Plus size={16} aria-hidden /> New post</button>}
      </div>
      <p className="lede">Plan what goes out and when. Posting to Instagram and Facebook from here arrives with the Meta connection.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className={`social-layout${dragging ? " is-dragging" : ""}`}>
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
          {canEdit && <div className="bucket-new"><button className="btn btn-primary" onClick={() => setEditing({})}><Plus size={16} aria-hidden /> New post</button></div>}
        <div className="social-main">
          <PageData state={live}>
            {(posts) => view === "calendar"
              ? <Calendar month={month} posts={posts} canEdit={canEdit} drag={drag} dragging={dragging} onOpen={(post) => setEditing({ post })} onAdd={(day) => setEditing({ day })} onDrop={toDay} />
              : <StatusList posts={posts} campaigns={camps} canEdit={canEdit} drag={drag} dragging={dragging} onOpen={(post) => setEditing({ post })} onDrop={toStatus} />}
          </PageData>
        </div>
        <Bucket posts={list} loading={live.status !== "ready"} canEdit={canEdit} drag={drag} dragging={dragging} onOpen={(post) => setEditing({ post })} onDrop={toBucket} />
      </div>
      {picking && (
        <TimePicker post={picking.post} day={picking.day} others={list.filter((p) => p.id !== picking.post.id)} onClose={() => setPicking(null)}
          onPick={(minutes) => { move(picking.post.id, { scheduledFor: atTime(picking.day, minutes) }); setPicking(null); }} />
      )}
      {editing && <PostDialog post={editing.post} day={editing.day} presetStatus={editing.status} campaigns={camps} canEdit={canEdit} onClose={() => setEditing(null)} />}
    </section>
    </DragId.Provider>
    </TouchOver.Provider>
  );
}

const timeLabel = (minutes: number) => atTime("2000-01-01", minutes).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const hourLabel = (hour: number) => atTime("2000-01-01", hour * 60).toLocaleTimeString(undefined, { hour: "numeric" });
const HOURS = Array.from({ length: 24 }, (_, h) => h);

/** Asked when a post with no time is dropped on a day: one column of the day in half hours, with the
 *  day's other posts in their places, so the new one can go in a gap. */
function TimePicker({ post, day, others, onPick, onClose }: { post: Post; day: string; others: Post[]; onPick(minutes: number): void; onClose(): void }) {
  const [chosen, setChosen] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const date = atTime(day, 0);
  const now = new Date();
  const nowMinutes = dayKey(now) === day ? now.getHours() * 60 + now.getMinutes() : null;
  const taken = useMemo(() => {
    const map = new Map<number, Post[]>();
    for (const p of postsByDay(others).get(day) ?? []) {
      const at = toDate(p.scheduledFor)!;
      const slot = at.getHours() * 60 + (at.getMinutes() < 30 ? 0 : 30);
      map.set(slot, [...(map.get(slot) ?? []), p]);
    }
    return map;
  }, [others, day]);
  // Open on the working day: 6am, or just before the current time if that is later.
  useEffect(() => {
    const first = Math.max(6, nowMinutes !== null ? Math.floor(nowMinutes / 60) - 1 : 6);
    scroller.current?.querySelector<HTMLElement>(`[data-hour="${Math.min(first, 14)}"]`)?.scrollIntoView({ block: "start" });
  }, [nowMinutes]);

  return (
    <Dialog title="Pick a time" onClose={onClose}>
      <p className="row-sub">
        {post.caption ? `“${post.caption.slice(0, 60)}${post.caption.length > 60 ? "…" : ""}”` : `${titleCase(post.platform)} post`} on{" "}
        <strong>{date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</strong>
      </p>
      <div className="tp-head">
        <span>{date.toLocaleDateString(undefined, { weekday: "long" })}</span>
        <strong>{date.getDate()}</strong>
      </div>
      <div className="tp-scroll" ref={scroller} role="radiogroup" aria-label="Time">
        {HOURS.map((h) => (
          <div key={h} className="tp-hour" data-hour={h}>
            <span className={`tp-label${nowMinutes !== null && Math.floor(nowMinutes / 60) === h ? " now" : ""}`}>{hourLabel(h)}</span>
            <div className="tp-slots">
              {[0, 30].map((m) => {
                const minutes = h * 60 + m;
                const on = chosen === minutes;
                return (
                  <button key={m} type="button" role="radio" aria-checked={on} aria-label={timeLabel(minutes)} className={`tp-slot${on ? " on" : ""}`}
                    onClick={() => setChosen(minutes)} onDoubleClick={() => onPick(minutes)}>
                    {on && <span className="tp-chosen">{post.caption || "This post"} · {timeLabel(minutes)}</span>}
                    {(taken.get(minutes) ?? []).map((p) => <span key={p.id} className={`tp-taken s-${p.status}`}>{p.caption || POST_STATUS_LABEL[p.status]}</span>)}
                  </button>
                );
              })}
              {nowMinutes !== null && Math.floor(nowMinutes / 60) === h && <span className={`tp-now${chosen === nowMinutes - (nowMinutes % 30) ? " on-fill" : ""}`} style={{ top: `${((nowMinutes % 60) / 60) * 100}%` }} aria-hidden />}
            </div>
          </div>
        ))}
      </div>
      <p className="muted small">Pick a half hour. You can set an exact minute later in the post.</p>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={chosen === null} onClick={() => chosen !== null && onPick(chosen)}>
          {chosen === null ? "Choose a time" : `Schedule for ${timeLabel(chosen)}`}
        </button>
      </div>
    </Dialog>
  );
}

/** The side window: every post, undated ones first, ready to be dragged onto the plan. */
function Bucket({ posts, loading, canEdit, drag, dragging, onOpen, onDrop }: {
  posts: Post[]; loading: boolean; canEdit: boolean; drag: Drag; dragging: string | null; onOpen(p: Post): void; onDrop(id: string): void;
}) {
  const [show, setShow] = useState<"all" | "undated">("all");
  const target = useDropTarget(canEdit, "bucket", onDrop);
  const undated = posts.filter((p) => !p.scheduledFor);
  const rows = (show === "all" ? posts : undated).slice().sort((a, b) => {
    const da = toDate(a.scheduledFor), db = toDate(b.scheduledFor);
    if (!da || !db) return da ? 1 : db ? -1 : (toDate(b.createdAt)?.getTime() ?? 0) - (toDate(a.createdAt)?.getTime() ?? 0);
    return da.getTime() - db.getTime();
  });
  return (
    <aside className={`card post-bucket${target.over ? " drop-over" : ""}`} aria-label="Posts" {...target.props}>
      <div className="bucket-head">
        <h2>Posts</h2>
        {canEdit && (
          <InfoTip label="How to move posts">
            <ul className="tip-list">
              <li>{TOUCH_ONLY ? "Press and hold a post, then drag it" : "Drag a post"} onto a day to give it a date.</li>
              <li>Drag it onto a status to move it.</li>
              <li>Drag it back here to take its date off.</li>
            </ul>
          </InfoTip>
        )}
      </div>
      <Filters<"all" | "undated"> label="Show" value={show} onChange={setShow}
        options={[{ value: "all", label: `All (${posts.length})` }, { value: "undated", label: `No date (${undated.length})` }]} />
      {loading ? <p className="muted" aria-busy="true">Loading…</p> : rows.length === 0 ? (
        <p className="muted bucket-empty">{posts.length === 0 ? "No posts yet. New ones land here." : "Every post has a date."}</p>
      ) : (
        <ul className="bucket-list">
          {rows.map((p) => {
            const at = toDate(p.scheduledFor);
            return (
              <li key={p.id}>
                <div role="button" tabIndex={0} className={`bucket-post s-${p.status}${dragging === p.id ? " dragging" : ""}`} onClick={() => onOpen(p)} onKeyDown={openOnKey(() => onOpen(p))} {...drag(p)}>
                  <span className="bucket-meta">
                    <span className="cal-platform">{titleCase(p.platform)}</span>
                    <span className={`badge${p.status === "scheduled" ? " badge-action" : ""}`}>{POST_STATUS_LABEL[p.status]}</span>
                  </span>
                  <span className="bucket-caption">{p.caption || "No caption yet"}</span>
                  <small className="muted">{at ? shortDateTime(at) : "No date"}</small>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}

function Calendar({ month, posts, canEdit, drag, dragging, onOpen, onAdd, onDrop }: {
  month: string; posts: Post[]; canEdit: boolean; drag: Drag; dragging: string | null; onOpen(p: Post): void; onAdd(day: string): void; onDrop(id: string, day: string): void;
}) {
  const weeks = useMemo(() => monthGrid(month), [month]);
  const byDay = useMemo(() => postsByDay(posts), [posts]);
  const today = dayKey(new Date());
  return (
    <>
      <div className="card calendar" role="grid" aria-label="Posts by day">
        <div className="cal-row cal-head" role="row">{WEEKDAYS.map((d) => <span key={d} role="columnheader">{d}</span>)}</div>
        {weeks.map((week) => (
          <div className="cal-row" role="row" key={week[0].key}>
            {week.map((d) => (
              <CalDay key={d.key} day={d} today={today} posts={byDay.get(d.key) ?? []} canEdit={canEdit} drag={drag} dragging={dragging} onOpen={onOpen} onAdd={onAdd} onDrop={onDrop} />
            ))}
          </div>
        ))}
      </div>
      <p className="muted small">Solid entries are scheduled or published; outlined ones are ideas and drafts.</p>
    </>
  );
}

function CalDay({ day: d, today, posts, canEdit, drag, dragging, onOpen, onAdd, onDrop }: {
  day: CalendarDay; today: string; posts: Post[]; canEdit: boolean; drag: Drag; dragging: string | null; onOpen(p: Post): void; onAdd(day: string): void; onDrop(id: string, day: string): void;
}) {
  const target = useDropTarget(canEdit, `day:${d.key}`, (id) => onDrop(id, d.key));
  return (
    <div role="gridcell" className={`cal-day${d.inMonth ? "" : " out"}${d.key === today ? " today" : ""}${target.over ? " drop-over" : ""}`} {...target.props}>
      <div className="cal-date">
        <span>{d.date.getDate()}</span>
        {canEdit && <button className="cal-add" onClick={() => onAdd(d.key)} aria-label={`Add a post on ${d.date.toLocaleDateString(undefined, { month: "long", day: "numeric" })}`}><Plus size={14} aria-hidden /></button>}
      </div>
      {posts.map((p) => (
        <div key={p.id} role="button" tabIndex={0} className={`cal-post s-${p.status}${dragging === p.id ? " dragging" : ""}`} onClick={() => onOpen(p)} onKeyDown={openOnKey(() => onOpen(p))} title={p.caption} {...drag(p)}>
          <span className="cal-platform">{titleCase(p.platform).slice(0, 2)}</span> {p.caption || POST_STATUS_LABEL[p.status]}
        </div>
      ))}
    </div>
  );
}

function StatusList({ posts, campaigns, canEdit, drag, dragging, onOpen, onDrop }: {
  posts: Post[]; campaigns: WithId<Campaign>[]; canEdit: boolean; drag: Drag; dragging: string | null; onOpen(p: Post): void; onDrop(id: string, status: PostStatus): void;
}) {
  const [status, setStatus] = useState<"all" | PostStatus>("all");
  const rows = posts.filter((p) => status === "all" || p.status === status)
    .sort((a, b) => (toDate(a.scheduledFor)?.getTime() ?? Infinity) - (toDate(b.scheduledFor)?.getTime() ?? Infinity));
  const campaign = (id?: string) => campaigns.find((c) => c.id === id)?.name;
  return (
    <>
      <div className="chip-row" role="group" aria-label="Status">
        <button type="button" className={`chip${status === "all" ? " chip-on" : ""}`} aria-pressed={status === "all"} onClick={() => setStatus("all")}>All ({posts.length})</button>
        {POST_STATUSES.map((s) => (
          <StatusChip key={s} status={s} count={posts.filter((p) => p.status === s).length} on={status === s} canEdit={canEdit} onPick={() => setStatus(s)} onDrop={(id) => onDrop(id, s)} />
        ))}
      </div>
      {rows.length === 0 ? <div className="card empty"><p>{posts.length === 0 ? "No posts planned yet." : "Nothing with this status."}</p></div> : (
        <div className="card table-card">
          <table className="table">
            <thead><tr><th>Post</th><th>Platform</th><th>Status</th><th>When</th><th>Campaign</th></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className={`clickable${dragging === p.id ? " dragging" : ""}`} onClick={() => onOpen(p)} {...drag(p)}>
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

/** A status filter that is also a drop target: dropping a post on it moves the post to that status. */
function StatusChip({ status, count, on, canEdit, onPick, onDrop }: { status: PostStatus; count: number; on: boolean; canEdit: boolean; onPick(): void; onDrop(id: string): void }) {
  const target = useDropTarget(canEdit, `status:${status}`, onDrop);
  return (
    <button type="button" className={`chip${on ? " chip-on" : ""}${target.over ? " drop-over" : ""}`} aria-pressed={on} onClick={onPick} {...target.props}>
      {POST_STATUS_LABEL[status]} ({count})
    </button>
  );
}

function PostDialog({ post, day, presetStatus, campaigns, canEdit, onClose }: { post?: Post; day?: string; presetStatus?: PostStatus; campaigns: WithId<Campaign>[]; canEdit: boolean; onClose(): void }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const existing = toDate(post?.scheduledFor);
  const [platform, setPlatform] = useState<SocialPost["platform"]>(post?.platform ?? "instagram");
  const [status, setStatus] = useState<PostStatus>(presetStatus ?? post?.status ?? (day ? "draft" : "idea"));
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
          <Field label="Platform"><Select value={platform} onChange={(e) => setPlatform(e.target.value as SocialPost["platform"])}>{PLATFORMS.map((p) => <option key={p} value={p}>{titleCase(p)}</option>)}</Select></Field>
          <Field label="Status"><Select value={status} onChange={(e) => setStatus(e.target.value as PostStatus)}>{POST_STATUSES.map((s) => <option key={s} value={s}>{POST_STATUS_LABEL[s]}</option>)}</Select></Field>
        </div>
        <Field label="Caption" hint={`${caption.length} of 5,000 characters`} error={show ? errors.caption : null}>
          <textarea rows={5} value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={5000} autoFocus />
        </Field>
        <div className="form-grid">
          <Field label="When" hint="Optional for ideas and drafts" error={show ? errors.when : null}><input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
          <Field label="Campaign" hint="Optional">
            <Select value={campaignId} onChange={(e) => setCampaign(e.target.value)}>
              <option value="">None</option>
              {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              <option value="__new__">New campaign…</option>
            </Select>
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
