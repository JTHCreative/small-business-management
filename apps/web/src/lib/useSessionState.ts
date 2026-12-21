import { useEffect, useState, type Dispatch, type SetStateAction } from "react";

function read<T>(key: string, initial: T): T {
  try {
    const saved = sessionStorage.getItem(key);
    return saved === null ? initial : (JSON.parse(saved) as T);
  } catch { return initial; }
}

/**
 * Like useState, but kept for the rest of the browser tab's session, so a page
 * that is left and come back to (opening an order, then going back) finds its
 * choices as they were. The value must survive JSON.
 */
export function useSessionState<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => read(key, initial));
  useEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked: just not remembered */ }
  }, [key, value]);
  return [value, setValue];
}

// ------------------------------------------------------------------ coming back to a list

const scrollKey = (list: string) => `sbm.scroll.${list}`;
const returning = new Set<string>();

/** How far down a list page is, saved as it scrolls. */
export function saveListScroll(list: string, y: number) {
  try { sessionStorage.setItem(scrollKey(list), String(Math.round(y))); } catch { /* not remembered */ }
}

/** Called by a page opened from a list: going back to that list should land where it was left. */
export function markReturnTo(list: string) {
  returning.add(list);
}

/** The spot to scroll the list back to, once, if this is a return from one of its pages. */
export function takeReturnScroll(list: string): number | null {
  if (!returning.delete(list)) return null;
  try {
    const y = Number(sessionStorage.getItem(scrollKey(list)));
    return Number.isFinite(y) && y > 0 ? y : null;
  } catch { return null; }
}
