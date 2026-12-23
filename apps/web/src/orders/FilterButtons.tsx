import { useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { Calendar, Check, ChevronDown, ChevronLeft, ChevronRight, Tag } from "lucide-react";
import { Popover } from "../ui/Popover";
import {
  ANY_DATE, MAX_TAG_FILTER, MONTH_NAMES, dateLabel, isBadRange, isDateActive, keyOfDate, monthKey,
  type DateFilter, type MonthKey, type TagFilter, type TagMatch,
} from "./filters";

/** The button both filters open from: the same pill as the other drop-downs in the row. */
function FilterPill({ icon, label, active, open, onClick, buttonRef, name }: {
  icon: ReactNode; label: string; active: boolean; open: boolean; name: string;
  onClick(): void; buttonRef: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <button
      ref={buttonRef} type="button" className={`pill-select filter-pill${active ? " is-active" : ""}`} aria-haspopup="dialog" aria-expanded={open}
      aria-label={`${name}: ${label}`} onClick={onClick}
    >
      <span className="pill-select-label">{icon}{label}</span>
      <ChevronDown size={14} className="pill-select-chevron" aria-hidden />
    </button>
  );
}

// ------------------------------------------------------------------ dates

type Mode = "months" | "range";

/**
 * "Dates": pick whole months from a year's 4 × 3 grid (any number, shift-click
 * for a run of them), or a range of days. The list follows each click.
 */
export function DateFilterButton({ value, onChange }: { value: DateFilter; onChange(v: DateFilter): void }) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>(value.kind === "range" ? "range" : "months");
  // What each mode last held, so flicking between them loses nothing.
  const [months, setMonths] = useState<MonthKey[]>(value.kind === "months" ? value.months : []);
  const [range, setRange] = useState(value.kind === "range" ? { from: value.from, to: value.to } : { from: "", to: "" });
  const today = new Date();
  const [year, setYear] = useState(() => {
    const latest = value.kind === "months" && value.months.length ? [...value.months].sort().at(-1)! : keyOfDate(today);
    return Number(latest.slice(0, 4));
  });
  const anchor = useRef<MonthKey | null>(null);

  const applyMonths = (next: MonthKey[]) => { setMonths(next); onChange(next.length ? { kind: "months", months: next } : ANY_DATE); };
  const applyRange = (next: { from: string; to: string }) => { setRange(next); onChange(next.from || next.to ? { kind: "range", ...next } : ANY_DATE); };
  function switchMode(m: Mode) {
    setMode(m);
    if (m === "months") applyMonths(months);
    else applyRange(range);
  }

  function clickMonth(key: MonthKey, e: MouseEvent) {
    // Shift-click: everything from the last month clicked to this one.
    if (e.shiftKey && anchor.current && anchor.current !== key) {
      const [a, b] = [anchor.current, key].sort();
      const run: MonthKey[] = [];
      const d = new Date(Number(a.slice(0, 4)), Number(a.slice(5)) - 1, 1);
      while (keyOfDate(d) <= b) { run.push(keyOfDate(d)); d.setMonth(d.getMonth() + 1); }
      applyMonths([...new Set([...months, ...run])].sort());
    } else {
      applyMonths(months.includes(key) ? months.filter((k) => k !== key) : [...months, key].sort());
    }
    anchor.current = key;
  }

  const elsewhere = months.filter((k) => !k.startsWith(`${year}-`)).length;
  const thisMonth = keyOfDate(today);
  const bad = isBadRange({ kind: "range", ...range });

  return (
    <>
      <FilterPill name="Dates" buttonRef={button} icon={<Calendar size={14} aria-hidden />} label={dateLabel(value)} active={isDateActive(value)} open={open} onClick={() => setOpen((v) => !v)} />
      {open && (
        <Popover anchor={button} label="Dates" onClose={() => setOpen(false)} width={300}>
          <div className="date-pop">
            <div className="segmented" role="radiogroup" aria-label="Choose dates by">
              {(["months", "range"] as Mode[]).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? "on" : undefined} onClick={() => switchMode(m)} data-autofocus={mode === m || undefined}>
                  {m === "months" ? "By month" : "Range"}
                </button>
              ))}
            </div>

            {mode === "months" ? (
              <>
                <div className="month-year">
                  <button type="button" className="icon-btn" aria-label="Previous year" onClick={() => setYear((y) => y - 1)}><ChevronLeft size={16} aria-hidden /></button>
                  <strong aria-live="polite">{year}</strong>
                  <button type="button" className="icon-btn" aria-label="Next year" onClick={() => setYear((y) => y + 1)}><ChevronRight size={16} aria-hidden /></button>
                </div>
                <div className="month-grid" role="group" aria-label={`Months of ${year}`}>
                  {MONTH_NAMES.map((name, m) => {
                    const key = monthKey(year, m);
                    const on = months.includes(key);
                    return (
                      <button
                        key={key} type="button" aria-pressed={on} className={`month${on ? " on" : ""}${key === thisMonth ? " current" : ""}`}
                        onClick={(e) => clickMonth(key, e)}
                      >
                        {name}
                      </button>
                    );
                  })}
                </div>
                <p className="muted small">
                  {months.length === 0 ? "Pick one or more months. Shift-click for a run of them."
                    : `${months.length} month${months.length === 1 ? "" : "s"} chosen${elsewhere ? `, ${elsewhere} in other years` : ""}.`}
                </p>
              </>
            ) : (
              <div className="range-fields">
                <label>From <input type="date" value={range.from} max={range.to || undefined} onChange={(e) => applyRange({ ...range, from: e.target.value })} /></label>
                <label>To <input type="date" value={range.to} min={range.from || undefined} onChange={(e) => applyRange({ ...range, to: e.target.value })} /></label>
                {bad && <p className="form-error small" role="alert">“From” is after “To”, so the dates are ignored.</p>}
                {!bad && <p className="muted small">Both days are included. Leave one empty for “since” or “until”.</p>}
              </div>
            )}

            <div className="pop-actions">
              <button type="button" className="linklike" disabled={!isDateActive(value) && !months.length && !range.from && !range.to}
                onClick={() => { setMonths([]); setRange({ from: "", to: "" }); onChange(ANY_DATE); }}>Clear</button>
              <button type="button" className="btn btn-small" onClick={() => { setOpen(false); button.current?.focus(); }}>Done</button>
            </div>
          </div>
        </Popover>
      )}
    </>
  );
}

// ------------------------------------------------------------------ tags

/** "Tags": tick one or more; show orders with any of them, or only those with all of them. */
export function TagFilterButton({ value, allTags, onChange, nameOf = (t) => t, matchLabel = "Show orders with", noTags = "No tags yet. Add them to orders in the Tags column, then filter by them here." }: {
  value: TagFilter; allTags: string[]; onChange(v: TagFilter): void;
  /** What to call a tag, when the values are ids rather than names. */
  nameOf?(tag: string): string;
  matchLabel?: string;
  /** What to say when there are no tags to filter by yet. */
  noTags?: string;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const chosen = value.tags;
  const label = chosen.length === 0 ? "All tags" : chosen.length === 1 ? nameOf(chosen[0]) : `${nameOf(chosen[0])} +${chosen.length - 1}`;
  const toggle = (t: string) => onChange({ ...value, tags: chosen.includes(t) ? chosen.filter((x) => x !== t) : [...chosen, t] });
  // A tag chosen earlier that has since left the list still shows, so it can be unticked.
  const options = [...new Set([...allTags, ...chosen])];

  return (
    <>
      <FilterPill name="Tags" buttonRef={button} icon={<Tag size={14} aria-hidden />} label={label} active={chosen.length > 0} open={open} onClick={() => setOpen((v) => !v)} />
      {open && (
        <Popover anchor={button} label="Filter by tags" onClose={() => setOpen(false)} width={260}>
          <div className="tag-pop">
            {options.length === 0 ? (
              <p className="muted small">{noTags}</p>
            ) : (
              <>
                <div className="segmented" role="radiogroup" aria-label={matchLabel}>
                  {(["any", "all"] as TagMatch[]).map((m) => (
                    <button key={m} type="button" role="radio" aria-checked={value.match === m} className={value.match === m ? "on" : undefined}
                      onClick={() => onChange({ ...value, match: m })}>
                      {m === "any" ? "Any of these" : "All of these"}
                    </button>
                  ))}
                </div>
                <ul className="tag-options" role="group" aria-label="Tags">
                  {options.map((t) => {
                    const on = chosen.includes(t);
                    return (
                      <li key={t}>
                        <button type="button" role="menuitemcheckbox" aria-checked={on} disabled={!on && chosen.length >= MAX_TAG_FILTER} onClick={() => toggle(t)}>
                          <span className={`check-box${on ? " on" : ""}`} aria-hidden>{on && <Check size={12} />}</span>
                          <span className="tag-option-name">{nameOf(t)}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            <div className="pop-actions">
              <button type="button" className="linklike" disabled={chosen.length === 0} onClick={() => onChange({ ...value, tags: [] })}>Clear</button>
              <button type="button" className="btn btn-small" onClick={() => { setOpen(false); button.current?.focus(); }}>Done</button>
            </div>
          </div>
        </Popover>
      )}
    </>
  );
}
