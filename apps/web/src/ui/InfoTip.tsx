import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Info } from "lucide-react";

/**
 * A small "i" that shows a note when pointed at, focused or tapped (tapping
 * again, or anywhere else, hides it). For help that would otherwise sit on the
 * page as a paragraph.
 */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const [pinned, setPinned] = useState(false);
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  // Placed against the window, not the card, so a scrolling card around it can't clip it.
  const [place, setPlace] = useState<{ top: number; left: number; width: number } | null>(null);
  const measure = () => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.min(280, window.innerWidth - 16);
    setPlace({ top: r.bottom + 6, left: Math.max(8, Math.min(r.left - 8, window.innerWidth - width - 8)), width });
  };
  useEffect(() => {
    if (!pinned) return;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setPinned(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setPinned(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [pinned]);
  return (
    <span ref={box} className={`info-tip${pinned ? " pinned" : ""}`} onPointerEnter={measure} onFocus={measure}>
      <button type="button" className="info-tip-button" aria-label={label} aria-describedby={id} aria-expanded={pinned} onClick={() => { measure(); setPinned((v) => !v); }}>
        <Info size={15} aria-hidden />
      </button>
      <span role="tooltip" id={id} className="info-tip-body" style={place ? { top: place.top, left: place.left, maxWidth: place.width } : undefined}>{children}</span>
    </span>
  );
}
