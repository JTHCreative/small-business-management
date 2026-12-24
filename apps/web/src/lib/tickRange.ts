import { useRef, type Dispatch, type MouseEvent, type RefObject, type SetStateAction } from "react";

/**
 * Tick or untick one row; with `shift`, every row from the last one clicked
 * (`anchor`) to this one, in the order shown, follows this one's new state.
 */
export function tickWithRange(ticked: Set<string>, shown: string[], id: string, anchor: string | null, shift: boolean): Set<string> {
  const next = new Set(ticked);
  const on = !ticked.has(id);
  const from = anchor ? shown.indexOf(anchor) : -1;
  const to = shown.indexOf(id);
  const run = shift && from >= 0 && to >= 0 ? shown.slice(Math.min(from, to), Math.max(from, to) + 1) : [id];
  for (const x of run) { if (on) next.add(x); else next.delete(x); }
  return next;
}

/**
 * The props for a row's tick box that make shift-click tick a run of rows, as
 * in a mail inbox. `shown` is the rows in the order they appear on screen.
 * `sharedAnchor` holds the last row clicked, for a list whose rows tick too.
 */
export function useTickRange(shown: string[], setTicked: Dispatch<SetStateAction<Set<string>>>, onChange?: () => void, sharedAnchor?: RefObject<string | null>) {
  const ownAnchor = useRef<string | null>(null);
  const anchor = sharedAnchor ?? ownAnchor;
  return (id: string) => ({
    // The click, not the change, carries whether shift was held.
    onClick: (e: MouseEvent<HTMLInputElement>) => {
      // Read both now: the state update runs later, after the anchor has moved to this row.
      const shift = e.shiftKey;
      const from = anchor.current;
      setTicked((cur) => tickWithRange(cur, shown, id, from, shift));
      anchor.current = id;
      onChange?.();
    },
    onChange: () => undefined,
    // Shift-click would otherwise also select the text between the two rows.
    onMouseDown: (e: MouseEvent<HTMLInputElement>) => { if (e.shiftKey) e.preventDefault(); },
  });
}
