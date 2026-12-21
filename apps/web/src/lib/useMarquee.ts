import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";

/** Pressing on any of these does what it always did; a rectangle starts only from plain parts of the page. */
const INTERACTIVE = "a, button, input, select, textarea, label, [role=button], [role=menuitem], [role=option], [contenteditable], thead";
/** Parts of the page that are not the list's: the navigation, filters, bars, notices, menus and windows. */
const ELSEWHERE = ".calendar, .topnav, .topnav-pill, .tabbar, .sheet-backdrop, .assistant-panel, dialog, .popover, .pill-select-list, .filter-bar, .filter-row, .bulk-bar, .notice, .page-head, .groups-panel";
/** How far the mouse must move before a press becomes a rectangle, so an ordinary click still opens the row. */
const THRESHOLD = 5;

/**
 * Click and drag to tick every row the rectangle passes over, as on a desktop.
 * The drag can start on a plain part of a row or anywhere around the list (the
 * margins beside it, the space below it): every row whose height the
 * rectangle crosses is ticked, whether or not it reaches across into the table.
 * Rows carry `data-row-id` inside `table`. Holding Shift, Ctrl or Cmd as the drag
 * starts adds to what is ticked already; otherwise the rectangle's rows replace
 * it. Near the top or bottom of the window the page scrolls, so long lists can
 * be swept. Mouse only: on touch screens a drag scrolls the page.
 *
 * `table` is the element around the rows; while it is on screen, presses on the page start a rectangle.
 * `startIn`, when given, is the only part of the page a rectangle may start from (the events window, say,
 * whose neighbour, the calendar, has drags of its own).
 */
export function useMarquee(
  enabled: boolean, table: RefObject<HTMLElement | null>, ticked: Set<string>, setTicked: Dispatch<SetStateAction<Set<string>>>,
  onChange?: () => void, startIn?: RefObject<HTMLElement | null>,
) {
  const stop = useRef<(() => void) | null>(null);
  const latest = useRef({ ticked, setTicked, onChange });
  latest.current = { ticked, setTicked, onChange };

  useEffect(() => {
    if (!enabled) return;
    document.addEventListener("mousedown", begin);
    return () => { document.removeEventListener("mousedown", begin); stop.current?.(); };
  }, [enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  function begin(e: MouseEvent) {
    const container = table.current;
    const target = e.target as Element | null;
    if (!container || e.button !== 0 || !target || !document.body.contains(target)) return;
    if (target.closest(INTERACTIVE) || (!container.contains(target) && target.closest(ELSEWHERE))) return;
    if (startIn && !startIn.current?.contains(target)) return;
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    // The start is kept relative to the table, so it moves with it: when the page scrolls, and when the bulk
    // bar appears above the table at the first tick and pushes it down.
    const at = container.getBoundingClientRect();
    const start = { x: e.clientX - at.left, y: e.clientY - at.top };
    const startNow = () => { const r = container.getBoundingClientRect(); return { x: start.x + r.left, y: start.y + r.top }; };
    let point = { x: e.clientX, y: e.clientY };
    let active = false;
    let base: Set<string> | null = null;
    let box: HTMLDivElement | null = null;
    let frame = 0;
    let scrollFrame = 0;
    // Stops the browser starting a text selection; the press still becomes a click if the mouse stays put.
    e.preventDefault();

    const draw = () => {
      frame = 0;
      const { x: x1, y: y1 } = startNow();
      const left = Math.min(x1, point.x), top = Math.min(y1, point.y), right = Math.max(x1, point.x), bottom = Math.max(y1, point.y);
      if (box) Object.assign(box.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
      const hits = new Set<string>();
      container.querySelectorAll<HTMLElement>("[data-row-id]").forEach((tr) => {
        const r = tr.getBoundingClientRect();
        // Rows span the list's width, so only their height counts: a rectangle in the margin beside the list ticks the rows level with it.
        if (r.bottom >= top && r.top <= bottom) hits.add(tr.dataset.rowId!);
      });
      const from = base ?? new Set<string>();
      latest.current.setTicked(new Set([...(additive ? from : []), ...hits]));
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(draw); };
    const edgeScroll = () => {
      const top = 90, bottom = window.innerHeight - 40;
      const dy = point.y < top ? (point.y - top) / 4 : point.y > bottom ? (point.y - bottom) / 4 : 0;
      if (dy) { window.scrollBy(0, dy); schedule(); }
      scrollFrame = requestAnimationFrame(edgeScroll);
    };

    const move = (ev: MouseEvent) => {
      point = { x: ev.clientX, y: ev.clientY };
      if (!active) {
        const s0 = startNow();
        if (Math.hypot(point.x - s0.x, point.y - s0.y) < THRESHOLD) return;
        active = true;
        box = document.createElement("div");
        box.className = "marquee";
        document.body.append(box);
        document.body.classList.add("marquee-active");
        base = new Set(latest.current.ticked);
        latest.current.onChange?.();
        scrollFrame = requestAnimationFrame(edgeScroll);
      }
      schedule();
    };
    const up = () => finish();
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") finish(true); };
    function finish(cancel = false) {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      document.removeEventListener("keydown", key);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(scrollFrame);
      box?.remove();
      document.body.classList.remove("marquee-active");
      stop.current = null;
      if (!active) return;
      // Escape puts the ticks back as they were before the drag.
      if (cancel && base) latest.current.setTicked(base);
      else draw();
      // The release after a drag must not also open the row it ends on.
      const swallow = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
      window.addEventListener("click", swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 300);
    }
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
    document.addEventListener("keydown", key);
    stop.current = () => finish(true);
  }
}
