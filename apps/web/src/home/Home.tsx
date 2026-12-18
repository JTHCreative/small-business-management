import { useMemo, useState } from "react";
import { GripVertical, Plus, RotateCcw, X } from "lucide-react";
import { Responsive, type Layout, type Layouts as RglLayouts } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import "react-resizable/css/styles.css";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import { useOrderCounts } from "../data/orders";
import { countWord } from "../lib/format";
import { PageTitle } from "../ui/bits";
import { useElementWidth } from "../lib/useElementWidth";
import {
  addWidget, BREAKPOINTS, buildLayouts, COLS, MIN_WIDTH, removeWidget, sameLayouts, type Breakpoint, type Layouts,
} from "./layout";
import { widgetsFor } from "./registry";
import { useDashboard } from "./useDashboard";

const ROW_HEIGHT = 60;
const GAP = 16;

/** Which grid size applies at a given width. */
function breakpointFor(width: number): Breakpoint {
  return BREAKPOINTS.find((bp) => width >= MIN_WIDTH[bp]) ?? "sm";
}

/** "Good morning, Olive": the person's own name keeps its case in a lowercase eyebrow. */
function Greeting({ name }: { name: string | null }) {
  const h = new Date().getHours();
  const part = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  return name ? <>{part}, <span className="keep-case">{name.split(" ")[0]}</span></> : <>{part}</>;
}

/** The day's headline: how many orders are waiting to go out. */
function HomeHeadline() {
  const { businessId } = useBusiness();
  const counts = useOrderCounts(businessId);
  if (counts.status !== "ready") return <>Home</>;
  const n = counts.data.toShip;
  if (n === 0) return <>Nothing waiting to <span className="accent-word">ship.</span></>;
  return <>{countWord(n)} {n === 1 ? "order is" : "orders are"} ready to <span className="accent-word">ship.</span></>;
}

export function Home() {
  const user = useUser();
  const { businessId, role } = useBusiness();
  const { allowed, byId, sizeOf, defaultIds } = useMemo(() => widgetsFor(role), [role]);
  const { state, save } = useDashboard(businessId, user.uid, sizeOf, defaultIds);

  const [draft, setDraft] = useState<Layouts | null>(null);
  const [gridRef, width] = useElementWidth<HTMLDivElement>();
  const breakpoint = breakpointFor(width);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (state.status === "loading") return <section className="page"><h1>Home</h1><p className="muted">Loading your dashboard…</p></section>;
  if (state.status === "error") return <section className="page"><h1>Home</h1><p role="alert">Couldn't load your dashboard. Try reloading the page.</p></section>;

  const editing = draft !== null;
  const layouts = draft ?? state.layouts;
  const onDashboard = new Set(layouts.lg.map((p) => p.widgetId));
  const available = allowed.filter((w) => !onDashboard.has(w.id));

  const rgl: RglLayouts = {};
  for (const bp of BREAKPOINTS) {
    rgl[bp] = layouts[bp].map((p) => {
      const def = byId.get(p.widgetId)!;
      return { i: p.widgetId, x: p.x, y: p.y, w: p.w, h: p.h, minW: Math.min(def.minW ?? 1, COLS[bp]), minH: def.minH ?? 1 };
    });
  }

  function onLayoutChange(_: Layout[], all: RglLayouts) {
    if (!draft) return; // outside edit mode the grid is read-only
    const next = { ...draft };
    for (const bp of BREAKPOINTS) {
      if (all[bp]) next[bp] = all[bp].map((l) => ({ widgetId: l.i, x: l.x, y: l.y, w: l.w, h: l.h }));
    }
    if (!sameLayouts(next, draft)) setDraft(next);
  }

  async function done() {
    if (!draft) return;
    if (sameLayouts(draft, state.status === "ready" ? state.layouts : draft) && !(state.status === "ready" && state.isDefault)) {
      setDraft(null);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await save(draft);
      setDraft(null);
      setAdding(false);
    } catch {
      setError("Couldn't save your layout. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="page page-wide">
      <div className="page-head">
        <PageTitle eyebrow={<Greeting name={user.displayName} />}>{editing ? "Arrange your dashboard" : <HomeHeadline />}</PageTitle>
        {editing ? (
          <div className="toolbar">
            <button className="btn" onClick={() => setAdding((a) => !a)} aria-expanded={adding} disabled={available.length === 0}>
              <Plus size={16} aria-hidden /> Add widget
            </button>
            <button className="btn" onClick={() => setDraft(buildLayouts(defaultIds, sizeOf))}><RotateCcw size={16} aria-hidden /> Reset</button>
            <button className="btn" onClick={() => { setDraft(null); setAdding(false); setError(null); }} disabled={saving}>Cancel</button>
            <button className="btn btn-primary" onClick={done} disabled={saving}>{saving ? "Saving…" : "Done"}</button>
          </div>
        ) : (
          <button className="btn" onClick={() => setDraft(state.layouts)}>Edit dashboard</button>
        )}
      </div>

      {editing && (
        <p className="muted small edit-hint">
          {breakpoint === "sm" ? "Drag a widget by its handle to reorder." : "Drag a widget by its handle to move it. Drag its corner to resize."}
          {" "}Each screen size keeps its own arrangement.
        </p>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}

      {editing && adding && (
        <div className="card add-panel">
          {available.length === 0 ? <p className="muted">Every widget is already on your dashboard.</p> : (
            <ul>
              {available.map((w) => (
                <li key={w.id}>
                  <div><strong>{w.title}</strong><span className="muted small">{w.description}</span></div>
                  <button className="btn" onClick={() => setDraft(addWidget(layouts, w.id, sizeOf))}><Plus size={16} aria-hidden /> Add</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {layouts.lg.length === 0 ? (
        <div className="card placeholder">
          <p>Your dashboard is empty.</p>
          {!editing && <button className="btn btn-primary" onClick={() => { setDraft(state.layouts); setAdding(true); }}>Add widgets</button>}
        </div>
      ) : (
        <div ref={gridRef}>
          {width > 0 && (
        <Responsive
          width={width}
          className={editing ? "grid editing" : "grid"}
          layouts={rgl}
          breakpoints={MIN_WIDTH}
          cols={COLS}
          rowHeight={ROW_HEIGHT}
          margin={[GAP, GAP]}
          containerPadding={[0, 0]}
          isDraggable={editing}
          isResizable={editing && breakpoint !== "sm"}
          draggableHandle=".widget-handle"
          onLayoutChange={onLayoutChange}
          useCSSTransforms
        >
          {layouts[breakpoint].map((p) => {
            const def = byId.get(p.widgetId)!;
            return (
              <article key={def.id} className="card widget" aria-labelledby={`w-${def.id}`}>
                <header className="widget-head">
                  {editing && (
                    <span className="widget-handle" title="Drag to move"><GripVertical size={16} aria-hidden /></span>
                  )}
                  <h2 id={`w-${def.id}`}>{def.title}</h2>
                  {editing && (
                    <button className="icon-btn" onClick={() => setDraft(removeWidget(layouts, def.id))} aria-label={`Remove ${def.title}`} title="Remove">
                      <X size={16} aria-hidden />
                    </button>
                  )}
                </header>
                <div className="widget-body"><def.Component /></div>
              </article>
            );
          })}
        </Responsive>
          )}
        </div>
      )}
    </section>
  );
}
