import { useEffect, useRef, useState } from "react";

const FIRST_MS = 4000;

/**
 * One line of text that fits its space. Too long, it ends in "…"; and every
 * so often (10 seconds by default) it slides across to show the end, holds a
 * moment, and slides back, like a ticker. Text that fits never moves, and
 * nothing moves for people who ask their device for less motion. The full text
 * is always in the tooltip.
 */
export function Ticker({ children, className, every = 10_000 }: { children: string; className?: string; every?: number }) {
  const outer = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const [scrolling, setScrolling] = useState(false);

  const played = useRef(false);

  // Waits, and slides the text across if it is cut off; then waits again.
  useEffect(() => {
    if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const o = outer.current, i = inner.current;
    if (!o || !i) return;

    if (scrolling) {
      // The slide itself: to the end, a pause, and back.
      const distance = Math.max(0, i.offsetWidth - o.clientWidth);
      const slide = i.animate(
        [
          { transform: "translateX(0)", offset: 0 },
          { transform: "translateX(0)", offset: 0.12 },
          { transform: `translateX(-${distance}px)`, offset: 0.55 },
          { transform: `translateX(-${distance}px)`, offset: 0.75 },
          { transform: "translateX(0)", offset: 1 },
        ],
        { duration: 2400 + distance * 28, easing: "ease-in-out" },
      );
      const done = () => { played.current = true; setScrolling(false); };
      slide.onfinish = done;
      slide.oncancel = () => setScrolling(false);
      return () => { slide.onfinish = null; slide.oncancel = null; slide.cancel(); };
    }

    let timer = 0;
    const wait = (ms: number) => {
      timer = window.setTimeout(() => (o.scrollWidth - o.clientWidth > 1 ? setScrolling(true) : wait(every)), ms);
    };
    wait(played.current ? every : FIRST_MS);
    return () => window.clearTimeout(timer);
  }, [scrolling, children, every]);

  return (
    <span ref={outer} className={`ticker${scrolling ? " is-scrolling" : ""}${className ? ` ${className}` : ""}`} title={children}>
      <span ref={inner} className="ticker-inner">{children}</span>
    </span>
  );
}
