import { useLayoutEffect, useState } from "react";

/**
 * Tracks an element's width, so the dashboard grid can lay itself out to fit.
 * Returns a callback ref: the element may mount later than the component
 * (after a loading state), and measuring starts whenever it appears.
 */
export function useElementWidth<T extends HTMLElement>() {
  const [el, setEl] = useState<T | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    // A width of 0 means the element is momentarily hidden, not that it shrank;
    // keep the last real width so the grid and its widgets are not torn down.
    const update = (w: number) => { if (w > 0) setWidth(Math.round(w)); };
    update(el.clientWidth);
    const observer = new ResizeObserver(([entry]) => update(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [setEl, width] as const;
}
