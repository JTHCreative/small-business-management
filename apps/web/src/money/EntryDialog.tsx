import { useState, type FormEvent } from "react";
import type { Category, Transaction } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { MANUAL_TYPES, createEntry, deleteEntry, updateEntry, type TxType } from "../data/money";
import { expenseCategories } from "../data/expenses";
import { moneyInput, parseMoney } from "../lib/money";
import { Field, explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";
import { Select } from "../ui/Select";

const TYPE_CHOICE: Record<TxType, string> = {
  expense: "Expense: something the business paid for",
  income: "Money in: a sale or income not recorded as an order",
  refund: "Refund: money given back to a customer",
  payout: "Payout: a platform moved your money to your bank",
  fee: "Platform fee",
};

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Add an entry by hand, or (for owners) edit or delete one. */
export function EntryDialog({ entry, categories, defaultMonth, defaultType = "expense", onClose }: {
  entry?: WithId<Transaction>; categories: WithId<Category>[]; defaultMonth?: string; defaultType?: TxType; onClose(): void;
}) {
  const user = useUser();
  const { businessId, business } = useBusiness();
  const now = today();
  // Adding while looking at a past month defaults to that month, not today.
  const startDate = entry?.date ?? (defaultMonth && defaultMonth !== now.slice(0, 7) ? `${defaultMonth}-01` : now);
  const [type, setType] = useState<TxType>(entry?.type ?? defaultType);
  const [amount, setAmount] = useState(entry ? moneyInput(entry.amount) : "");
  const [date, setDate] = useState(startDate);
  const [description, setDescription] = useState(entry?.description ?? "");
  const [categoryId, setCategory] = useState(entry?.categoryId ?? "");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const kind = type === "income" ? "income" : "expense";
  // Expenses offer the planner's built-in categories first, then the business's own.
  const options: { id: string; name: string }[] = type === "payout" ? []
    : kind === "expense" ? expenseCategories(categories)
    : categories.filter((c) => c.kind === kind && !c.deletedAt).sort((a, b) => a.name.localeCompare(b.name));
  const chosen = options.some((c) => c.id === categoryId) ? categoryId : "";
  const value = parseMoney(amount);
  const errors = {
    amount: value === null ? "Enter an amount like 12.00" : value === 0 ? "Enter an amount above zero" : null,
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? (date > now ? "That date is in the future" : null) : "Choose a date",
    description: description.trim() ? null : "Say what this was",
  };
  const valid = !errors.amount && !errors.date && !errors.description;

  async function run(action: () => Promise<void>, fallback: string) {
    setBusy(true);
    setError(null);
    try { await action(); onClose(); }
    catch (e) { setError(explain(e, fallback)); setBusy(false); }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setShow(true);
    if (!valid) return;
    const input = { type, amount: value!, date, description: description.trim(), categoryId: chosen };
    void run(() => (entry ? updateEntry(businessId, user.uid, entry.id, input) : createEntry(businessId, user.uid, business.currency, input)),
      "Couldn't save. Nothing was changed; try again.");
  }

  if (confirming && entry) {
    return (
      <Dialog title="Delete this entry?" onClose={onClose}>
        <p>“{entry.description || "Entry"}” will be removed from your totals. This can't be undone.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button className="btn" onClick={() => setConfirming(false)} disabled={busy}>Keep it</button>
          <button className="btn btn-primary" disabled={busy} onClick={() => run(() => deleteEntry(businessId, entry.id), "Couldn't delete. Try again.")}>{busy ? "Deleting…" : "Delete entry"}</button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title={entry ? "Edit entry" : "Add an entry"} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <Field label="What kind?">
          <Select value={type} onChange={(e) => setType(e.target.value as TxType)}>
            {MANUAL_TYPES.map((t) => <option key={t} value={t}>{TYPE_CHOICE[t]}</option>)}
          </Select>
        </Field>
        <div className="form-grid">
          <Field label="Amount" error={show ? errors.amount : null}>
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" autoFocus />
          </Field>
          <Field label="Date" error={show ? errors.date : null}>
            <input type="date" value={date} max={now} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <Field label="What was it?" error={show ? errors.description : null}>
          <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} placeholder={type === "expense" ? "Padded mailers" : ""} />
        </Field>
        {type !== "payout" && (
          <Field label="Category" hint={options.length === 0 ? "No categories of this kind yet. An owner can add them at the bottom of the Money page." : "Optional"}>
            <Select value={chosen} onChange={(e) => setCategory(e.target.value)} disabled={options.length === 0}>
              <option value="">None</option>
              {options.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
        )}
        {type === "payout" && <p className="muted small">Payouts are your own money moving between accounts, so they don't change what you kept.</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          {entry && <button type="button" className="btn btn-danger" onClick={() => setConfirming(true)} disabled={busy}>Delete</button>}
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Dialog>
  );
}
