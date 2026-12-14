import { MAX_WIDGETS, type WidgetPlacement } from "@sbm/schema";

export const BREAKPOINTS = ["lg", "md", "sm"] as const;
export type Breakpoint = (typeof BREAKPOINTS)[number];
export type Layouts = Record<Breakpoint, WidgetPlacement[]>;

/** Grid columns at each size: desktop, tablet, phone. */
export const COLS: Record<Breakpoint, number> = { lg: 12, md: 6, sm: 1 };
/** Minimum grid width in px at which each size applies. */
export const MIN_WIDTH: Record<Breakpoint, number> = { lg: 960, md: 600, sm: 0 };

export type WidgetSize = { w: number; h: number; minW?: number; minH?: number };
export type SizeLookup = (widgetId: string) => WidgetSize | undefined;

const bottom = (layout: WidgetPlacement[]) => layout.reduce((m, p) => Math.max(m, p.y + p.h), 0);

/** A widget's width when first placed at a given size. */
function widthAt(bp: Breakpoint, size: WidgetSize): number {
  if (bp === "lg") return Math.min(size.w, COLS.lg);
  if (bp === "md") return size.w > 4 ? 6 : 3;
  return 1;
}

/** Flow widgets left to right, wrapping when a row is full. */
function flow(bp: Breakpoint, ids: string[], sizeOf: SizeLookup): WidgetPlacement[] {
  const out: WidgetPlacement[] = [];
  let x = 0, y = 0, rowH = 0;
  for (const widgetId of ids) {
    const size = sizeOf(widgetId);
    if (!size) continue;
    const w = widthAt(bp, size);
    if (x + w > COLS[bp]) { x = 0; y += rowH; rowH = 0; }
    out.push({ widgetId, x, y, w, h: size.h });
    x += w;
    rowH = Math.max(rowH, size.h);
  }
  return out;
}

export function buildLayouts(ids: string[], sizeOf: SizeLookup): Layouts {
  return { lg: flow("lg", ids, sizeOf), md: flow("md", ids, sizeOf), sm: flow("sm", ids, sizeOf) };
}

const int = (n: unknown, fallback: number) => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.round(n)) : fallback);

/**
 * Turn whatever was saved into a usable layout: drop widgets that no longer
 * exist or that this person may not see, clamp sizes to the grid, and make
 * sure all three sizes show the same set of widgets.
 */
export function normalize(saved: unknown, sizeOf: SizeLookup, fallbackIds: string[]): Layouts {
  const raw = (saved && typeof saved === "object" ? saved : {}) as Partial<Record<Breakpoint, unknown>>;
  const clean = (bp: Breakpoint): WidgetPlacement[] => {
    const list = Array.isArray(raw[bp]) ? (raw[bp] as Record<string, unknown>[]) : [];
    const seen = new Set<string>();
    const out: WidgetPlacement[] = [];
    for (const p of list) {
      const widgetId = typeof p?.widgetId === "string" ? p.widgetId : "";
      const size = sizeOf(widgetId);
      if (!size || seen.has(widgetId)) continue;
      seen.add(widgetId);
      const w = Math.min(Math.max(int(p.w, size.w), size.minW ?? 1), COLS[bp]);
      out.push({
        widgetId,
        w,
        h: Math.max(int(p.h, size.h), size.minH ?? 1),
        x: Math.min(int(p.x, 0), COLS[bp] - w),
        y: int(p.y, 0),
      });
    }
    return out;
  };

  const cleaned = { lg: clean("lg"), md: clean("md"), sm: clean("sm") };
  const source = BREAKPOINTS.find((bp) => Array.isArray(raw[bp]));
  if (!source) return buildLayouts(fallbackIds, sizeOf);

  // The first size that was saved decides which widgets are on the dashboard.
  const ids = cleaned[source].map((p) => p.widgetId);
  const result = {} as Layouts;
  for (const bp of BREAKPOINTS) {
    const kept = cleaned[bp].filter((p) => ids.includes(p.widgetId));
    const missing = ids.filter((id) => !kept.some((p) => p.widgetId === id));
    const added = flow(bp, missing, sizeOf).map((p) => ({ ...p, y: p.y + bottom(kept) }));
    result[bp] = [...kept, ...added];
  }
  return result;
}

export function addWidget(layouts: Layouts, widgetId: string, sizeOf: SizeLookup): Layouts {
  const size = sizeOf(widgetId);
  if (!size || layouts.lg.some((p) => p.widgetId === widgetId) || layouts.lg.length >= MAX_WIDGETS) return layouts;
  const result = {} as Layouts;
  for (const bp of BREAKPOINTS) {
    result[bp] = [...layouts[bp], { widgetId, x: 0, y: bottom(layouts[bp]), w: widthAt(bp, size), h: size.h }];
  }
  return result;
}

export function removeWidget(layouts: Layouts, widgetId: string): Layouts {
  const result = {} as Layouts;
  for (const bp of BREAKPOINTS) result[bp] = layouts[bp].filter((p) => p.widgetId !== widgetId);
  return result;
}

/** Exactly the fields the security rules and schema allow, as whole numbers. */
export function toSaved(layouts: Layouts): Layouts {
  const result = {} as Layouts;
  for (const bp of BREAKPOINTS) {
    result[bp] = layouts[bp].slice(0, MAX_WIDGETS).map(({ widgetId, x, y, w, h }) => ({
      widgetId, x: int(x, 0), y: int(y, 0), w: Math.max(1, int(w, 1)), h: Math.max(1, int(h, 1)),
    }));
  }
  return result;
}

export const sameLayouts = (a: Layouts, b: Layouts) => JSON.stringify(toSaved(a)) === JSON.stringify(toSaved(b));
