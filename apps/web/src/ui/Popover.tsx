import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

/**
 * A small floating panel under a button (or above it, when there is no room
 * below), drawn over everything else. Closes on a click outside, on Escape
 * (focus goes back to the button) and when the page scrolls or resizes.
 * Clicks inside never reach a clickable table row around the button.
 */
export function Popover({ anchor, onClose, label, className, width = 280, children }: {
  anchor: RefObject<HTMLElement | null>;
  onClose(): void;
  label: string;
  className?: string;
  /** The panel's width in pixels; it shrinks to fit narrow screens. */
  width?: number;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ top?: number; bottom?: number; left: number; width: number; maxHeight: number } | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const r = anchor.current?.getBoundingClientRect();
    if (!r) return;
    const w = Math.min(width, window.innerWidth - 16);
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const flip = below < 320 && above > below;
    setPlace({
      left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)), width: w, maxHeight: Math.max(180, flip ? above : below),
      ...(flip ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
    });
  }, [anchor, width]);

  useEffect(() => {
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !anchor.current?.contains(t)) close.current();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      close.current();
      anchor.current?.focus();
    };
    const leave = (e: Event) => { if (!panel.current?.contains(e.target as Node)) close.current(); };
    const resize = () => close.current();
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", leave, true);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", leave, true);
      window.removeEventListener("resize", resize);
    };
  }, [anchor]);

  // Focus the first thing to use inside, so the keyboard carries on from the button.
  useEffect(() => {
    if (place) panel.current?.querySelector<HTMLElement>("[data-autofocus], input, button:not(:disabled)")?.focus();
  }, [place === null]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!place) return null;
  const host = anchor.current?.closest("dialog") ?? document.body;
  return createPortal(
    <div
      ref={panel} role="dialog" aria-label={label} className={`popover${className ? ` ${className}` : ""}`} style={place}
      onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    host,
  );
}
