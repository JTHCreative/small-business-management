import { createContext, useCallback, useContext, useEffect, useRef, useState, type DragEvent, type TouchEvent } from "react";

/*
 * Dragging things onto a calendar, shared by Social (posts) and Events.
 * A mouse uses the browser's own drag; a phone or tablet uses press and hold.
 * Drop targets carry a key ("day:2026-12-23", "bucket"…) so a finger can find them.
 */

/** The drag carries only the item's id, under a type of our own so stray drags (files, text) are ignored. */
export const DRAG_TYPE = "application/x-sbm-item";

/** What an item needs to be dragged: nothing at all for people who can only look. */
export type Drag<T> = (item: T) => object;

/** Phones and tablets: no mouse, so items are dragged with a press and hold instead of the browser's drag. */
export const TOUCH_ONLY = typeof matchMedia === "function" && matchMedia("(hover: none) and (pointer: coarse)").matches;
const HOLD_MS = 350;

/** Which drop target a finger is over, by its key, so it can light up like a mouse hover. */
export const TouchOver = createContext<string | null>(null);
/** The item being dragged right now, so a drop target need not depend on what the browser exposes of the drag's data. */
export const DragId = createContext<string | null>(null);

/** A place an item can be dropped. Its key ("day:2026-12-23", "bucket", "status:draft") is how a
 *  finger finds it. `over` is true while an item is held above it, for the highlight. */
export function useDropTarget(enabled: boolean, key: string, onDrop: (id: string) => void) {
  const [over, setOver] = useState(false);
  const touchOver = useContext(TouchOver);
  const dragId = useContext(DragId);
  if (!enabled) return { over: false, props: {} };
  return {
    over: over || touchOver === key,
    props: {
      "data-drop": key,
      onDragOver: (e: DragEvent) => {
        // One of our items is being dragged: ours by state, or by the data it carries (a copy of the list, as some browsers hand over a list that is not an array).
        if (!dragId && !Array.from(e.dataTransfer.types).includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setOver(true);
      },
      onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); },
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        setOver(false);
        const id = e.dataTransfer.getData(DRAG_TYPE) || dragId;
        if (id) onDrop(id);
      },
    },
  };
}

export type TouchDragEvents = { onStart(id: string): void; onOver(key: string | null): void; onDrop(id: string, key: string): void; onEnd(): void };

/** Touch dragging. Press and hold an item for a moment, then move: a small card follows the finger,
 *  the page scrolls when the finger nears the top or bottom edge, and lifting the finger drops the
 *  post on whatever is underneath. Moving before the hold completes is an ordinary scroll. */
export function useTouchDrag<T extends { id: string }>(enabled: boolean, events: TouchDragEvents, label: (item: T) => string) {
  const labelOf = useRef(label);
  labelOf.current = label;
  const latest = useRef(events);
  latest.current = events;
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  return useCallback((p: T) => ({
    onTouchStart: (e: TouchEvent) => {
      if (!enabled || e.touches.length !== 1) return;
      stop.current?.();
      const first = e.touches[0];
      const start = { x: first.clientX, y: first.clientY };
      let point = start;
      let active = false;
      let over: string | null = null;
      let ghost: HTMLDivElement | null = null;
      let frame = 0;

      const findTarget = () => {
        const el = document.elementFromPoint(point.x, point.y)?.closest<HTMLElement>("[data-drop]");
        const key = el?.dataset.drop ?? null;
        if (key !== over) { over = key; latest.current.onOver(key); }
      };
      const place = () => { if (ghost) ghost.style.transform = `translate(${point.x - 24}px, ${point.y - 56}px)`; };
      // Near the top, or near the tab bar at the bottom, the page scrolls so far-off days can be reached.
      const edgeScroll = () => {
        const top = 90, bottom = window.innerHeight - 150;
        const dy = point.y < top ? (point.y - top) / 5 : point.y > bottom ? (point.y - bottom) / 5 : 0;
        if (dy) { window.scrollBy(0, dy); findTarget(); }
        frame = requestAnimationFrame(edgeScroll);
      };
      const timer = window.setTimeout(() => {
        active = true;
        navigator.vibrate?.(15);
        ghost = document.createElement("div");
        ghost.className = "drag-ghost";
        ghost.textContent = labelOf.current(p);
        document.body.append(ghost);
        place();
        latest.current.onStart(p.id);
        findTarget();
        frame = requestAnimationFrame(edgeScroll);
      }, HOLD_MS);

      const move = (ev: globalThis.TouchEvent) => {
        const t = ev.touches[0];
        point = { x: t.clientX, y: t.clientY };
        if (!active) { if (Math.hypot(point.x - start.x, point.y - start.y) > 10) finish(false); return; }
        ev.preventDefault(); // holding an item: the finger drags it, not the page
        place();
        findTarget();
      };
      const lift = () => finish(true);
      const cancel = () => finish(false);
      const noMenu = (ev: Event) => ev.preventDefault(); // a long press would otherwise open the browser's menu
      function finish(drop: boolean) {
        window.clearTimeout(timer);
        cancelAnimationFrame(frame);
        document.removeEventListener("touchmove", move);
        document.removeEventListener("touchend", lift);
        document.removeEventListener("touchcancel", cancel);
        document.removeEventListener("contextmenu", noMenu);
        ghost?.remove();
        stop.current = null;
        if (!active) return;
        if (drop && over) latest.current.onDrop(p.id, over);
        latest.current.onEnd();
        // The tap that ends a drag must not also open the item.
        const swallow = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
        window.addEventListener("click", swallow, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 400);
      }
      document.addEventListener("touchmove", move, { passive: false });
      document.addEventListener("touchend", lift);
      document.addEventListener("touchcancel", cancel);
      document.addEventListener("contextmenu", noMenu);
      stop.current = () => finish(false);
    },
  }), [enabled]);
}

/**
 * The props that make an item draggable: the browser's drag for a mouse, press
 * and hold for touch. `setDragging` hears the id while it is held.
 */
export function dragProps<T extends { id: string }>(enabled: boolean, touchDrag: (item: T) => object, setDragging: (id: string | null) => void): Drag<T> {
  return (item) => !enabled ? {} : TOUCH_ONLY ? touchDrag(item) : {
    ...touchDrag(item),
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData(DRAG_TYPE, item.id);
      e.dataTransfer.setData("text/plain", item.id); // some browsers will not start a drag that carries only a custom type
      e.dataTransfer.effectAllowed = "move";
      setDragging(item.id);
    },
    onDragEnd: () => setDragging(null),
  };
}
