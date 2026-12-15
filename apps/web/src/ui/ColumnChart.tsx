import { useState } from "react";

export type Column = { key: string; label: string; long: string; value: number; detail?: string };

/** A round number at or above the largest value, so the axis reads cleanly. */
export function niceMax(max: number): number {
  if (max <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(max));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * pow >= max)!;
  return step * pow;
}

/**
 * Single-series column chart. One colour, thin columns with rounded tops on a
 * shared baseline, hairline gridlines, and a readout that follows hover and
 * keyboard focus. The same numbers are available as a table underneath.
 */
export function ColumnChart({ columns, format, formatAxis, title, valueLabel, showEvery = 1 }: {
  columns: Column[]; format(v: number): string; formatAxis(v: number): string; title: string; valueLabel: string; showEvery?: number;
}) {
  const [active, setActive] = useState<number | null>(null);
  const top = niceMax(Math.max(...columns.map((c) => c.value), 0));
  const ticks = [top, top / 2, 0];
  const focus = active === null ? null : columns[active];

  return (
    <figure className="chart">
      <figcaption className="chart-readout" aria-live="polite">
        {focus ? <><strong>{focus.long}</strong> · <span className="num">{format(focus.value)}</span>{focus.detail ? ` · ${focus.detail}` : ""}</> : <span className="muted">{title}</span>}
      </figcaption>
      <div className="chart-body">
        <div className="chart-axis" aria-hidden>{ticks.map((t) => <span key={t} className="num">{formatAxis(t)}</span>)}</div>
        <div className="chart-plot" onMouseLeave={() => setActive(null)}>
          <div className="chart-grid" aria-hidden><span /><span /><span /></div>
          {columns.map((c, i) => (
            <button key={c.key} type="button" className={`chart-slot${active === i ? " on" : ""}`}
              aria-label={`${c.long}: ${format(c.value)}${c.detail ? `, ${c.detail}` : ""}`}
              onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}>
              <span className="chart-col" style={{ height: `${(Math.max(c.value, 0) / top) * 100}%` }} />
            </button>
          ))}
        </div>
        <div className="chart-labels" aria-hidden>
          {columns.map((c, i) => <span key={c.key}>{i % showEvery === 0 ? c.label : ""}</span>)}
        </div>
      </div>
      <details className="chart-table">
        <summary>Show as a table</summary>
        <table className="table table-plain">
          <thead><tr><th>When</th><th className="right">{valueLabel}</th></tr></thead>
          <tbody>{columns.map((c) => <tr key={c.key}><td>{c.long}</td><td className="right num">{format(c.value)}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}
