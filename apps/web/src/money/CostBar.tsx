import { useRef, useState } from "react";
import type { Transaction } from "@sbm/schema";
import type { WithId } from "../data/common";
import { parseDay, shortDate } from "../lib/format";
import type { Async } from "../lib/useAsync";
import { Popover } from "../ui/Popover";

/** One category's bar. Clicking anywhere on it opens the expenses that make it up, dearest first. */
export function CostBar({ name, amount, share, expenses, format }: {
  name: string; amount: number; /** Of the longest bar, 0 to 1. */ share: number; expenses: Async<WithId<Transaction>[]>; format(n: number): string;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <tr className="cost-row">
      <th scope="row">{name}</th>
      <td className="bar-cell">
        <button ref={button} type="button" className="bar-btn" aria-haspopup="dialog" aria-expanded={open} aria-label={`What's in ${name}`} title="See what's in it" onClick={() => setOpen((v) => !v)}>
          <span className="bar" style={{ width: `${Math.max(share * 100, 1)}%` }} />
        </button>
        {open && (
          <Popover anchor={button} label={name} onClose={() => setOpen(false)} width={320}>
            <div className="cost-pop">
              <strong>{name}</strong>
              {expenses.status === "loading" ? <p className="muted small">Loading…</p>
                : expenses.status === "error" ? <p className="small" role="alert">Couldn't load these. Try again in a moment.</p> : (
                  <ul>
                    {[...expenses.data].sort((a, b) => b.amount - a.amount).map((e) => (
                      <li key={e.id}>
                        <span>{e.description || "Expense"}<small className="muted">{[e.vendor, shortDate(parseDay(e.date))].filter(Boolean).join(" · ")}</small></span>
                        <span className="num">{format(e.amount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              <p className="cost-total"><span>Total</span><span className="num">{format(amount)}</span></p>
            </div>
          </Popover>
        )}
      </td>
      <td className="num">{format(amount)}</td>
    </tr>
  );
}
