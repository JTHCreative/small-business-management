import {
  Children, Fragment, isValidElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type ChangeEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactElement, type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

type Option = { value: string; label: ReactNode; text: string; disabled: boolean };

/** Reads `<option>` children (arrays, fragments and conditionals included) into a plain list. */
function readOptions(children: ReactNode): Option[] {
  const out: Option[] = [];
  const visit = (nodes: ReactNode) => {
    Children.forEach(nodes, (child) => {
      if (!isValidElement(child)) return;
      const el = child as ReactElement<{ value?: string | number; disabled?: boolean; children?: ReactNode }>;
      if (el.type === Fragment) { visit(el.props.children); return; }
      if (el.type !== "option") return;
      const label = el.props.children;
      const text = Children.toArray(label).map((c) => (typeof c === "string" || typeof c === "number" ? String(c) : "")).join("");
      out.push({ value: String(el.props.value ?? text), label, text, disabled: Boolean(el.props.disabled) });
    });
  };
  visit(children);
  return out;
}

type Props = {
  value: string;
  /** Called like a native select's: `e.target.value` is the chosen value. */
  onChange(e: ChangeEvent<HTMLSelectElement>): void;
  children: ReactNode;
  disabled?: boolean;
  "aria-label"?: string;
  id?: string;
  className?: string;
  /**
   * "inline": the look of the order status pill, for drop-downs inside table rows
   * and beside a page's details: the choice in a rounded pill, the arrow just
   * outside it on the right.
   */
  look?: "inline";
  /** Shown in the pill instead of the chosen option's label (a shorter form of it, say). */
  valueLabel?: ReactNode;
};

/**
 * A drop-in for the native select in the look of the order status pill: a rounded pill
 * with a small arrow on the right, which opens a menu when clicked. Takes the
 * same `<option>` children and `onChange` as the native one.
 */
export function Select({ value, onChange, children, disabled, className, id, look, valueLabel, ...aria }: Props) {
  const options = useMemo(() => readOptions(children), [children]);
  const selected = options.find((o) => o.value === value) ?? options[0];
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<{ top?: number; bottom?: number; left: number; minWidth: number; maxHeight: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const typed = useRef({ text: "", at: 0 });

  const close = (refocus = true) => { setOpen(false); if (refocus) button.current?.focus(); };
  const choose = (o: Option) => {
    if (o.disabled) return;
    close();
    if (o.value !== selected?.value) onChange({ target: { value: o.value }, currentTarget: { value: o.value } } as unknown as ChangeEvent<HTMLSelectElement>);
  };

  // Where the menu goes: under the pill, or above it when there is no room below.
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const r = button.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const flip = below < 200 && above > below;
    const room = Math.max(120, Math.min(288, flip ? above : below));
    setPlace({
      left: Math.max(8, Math.min(r.left, window.innerWidth - Math.max(r.width, 180) - 8)), minWidth: Math.max(r.width, 160), maxHeight: room,
      ...(flip ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>("[data-active=true]")?.scrollIntoView({ block: "nearest" });
  }, [open, active, place]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!button.current?.contains(t) && !list.current?.contains(t)) setOpen(false);
    };
    const leave = (e: Event) => { if (!list.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    window.addEventListener("scroll", leave, true);
    window.addEventListener("resize", leave);
    return () => { document.removeEventListener("mousedown", away); window.removeEventListener("scroll", leave, true); window.removeEventListener("resize", leave); };
  }, [open]);

  const openMenu = () => { setActive(Math.max(0, options.findIndex((o) => o.value === selected?.value))); setOpen(true); };
  const step = (from: number, dir: 1 | -1) => {
    for (let i = from + dir; i >= 0 && i < options.length; i += dir) if (!options[i].disabled) return i;
    return from;
  };

  function onButtonKey(e: ReactKeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") { e.preventDefault(); if (!open) openMenu(); }
  }
  function onListKey(e: ReactKeyboardEvent) {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === "Tab") setOpen(false);
    else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => step(a, 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => step(a, -1)); }
    else if (e.key === "Home") { e.preventDefault(); setActive(step(-1, 1)); }
    else if (e.key === "End") { e.preventDefault(); setActive(step(options.length, -1)); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); const o = options[active]; if (o) choose(o); }
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      // Typing a few letters jumps to the option that starts with them.
      const now = Date.now();
      const t = typed.current;
      t.text = now - t.at > 700 ? e.key.toLowerCase() : t.text + e.key.toLowerCase();
      t.at = now;
      const hit = options.findIndex((o) => !o.disabled && o.text.toLowerCase().startsWith(t.text));
      if (hit >= 0) setActive(hit);
    }
  }
  useEffect(() => { if (open) list.current?.focus(); }, [open, place]);

  const host = open ? (button.current?.closest("dialog") ?? document.body) : null;
  return (
    <>
      <button
        ref={button} id={id} type="button" className={`pill-select${look ? ` ${look}` : ""}${className ? ` ${className}` : ""}${selected?.value === "" ? " is-empty" : ""}`}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} disabled={disabled}
        {...aria}
        onClick={(e) => { e.stopPropagation(); if (open) close(false); else openMenu(); }}
        onKeyDown={onButtonKey}
      >
        <span className="pill-select-label">{valueLabel ?? selected?.label ?? ""}</span>
        <ChevronDown size={14} className="pill-select-chevron" aria-hidden />
      </button>
      {host && place && createPortal(
        <ul
          ref={list} id={listId} role="listbox" tabIndex={-1} className="pill-select-list" aria-label={aria["aria-label"]}
          aria-activedescendant={`${listId}-${active}`} style={place} onKeyDown={onListKey}
          onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}
        >
          {options.map((o, i) => (
            <li
              key={`${o.value}-${i}`} id={`${listId}-${i}`} role="option" aria-selected={o.value === selected?.value} aria-disabled={o.disabled || undefined}
              data-active={i === active} className="pill-select-option" onMouseMove={() => !o.disabled && setActive(i)} onClick={() => choose(o)}
            >
              <span className="pill-select-option-label">{o.label}</span>
              {o.value === selected?.value && <Check size={14} aria-hidden />}
            </li>
          ))}
        </ul>,
        host,
      )}
    </>
  );
}
