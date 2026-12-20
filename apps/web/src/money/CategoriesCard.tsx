import { useState, type FormEvent } from "react";
import type { Category } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { addCategory } from "../data/money";
import { explain } from "../ui/bits";
import { Select } from "../ui/Select";

export function CategoriesCard({ categories, canEdit }: { categories: WithId<Category>[]; canEdit: boolean }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Category["kind"]>("expense");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = categories.filter((c) => !c.deletedAt).sort((a, b) => a.name.localeCompare(b.name));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    if (live.some((c) => c.kind === kind && c.name.toLowerCase() === trimmed.toLowerCase())) { setError("You already have that category."); return; }
    setBusy(true);
    setError(null);
    try { await addCategory(businessId, user.uid, trimmed, kind); setName(""); }
    catch (err) { setError(explain(err, "Couldn't add that. Try again.")); }
    finally { setBusy(false); }
  }

  const group = (k: Category["kind"], label: string) => (
    <div>
      <p className="eyebrow">{label}</p>
      {live.some((c) => c.kind === k)
        ? <div className="chip-row">{live.filter((c) => c.kind === k).map((c) => <span key={c.id} className="tag tag-lg">{c.name}</span>)}</div>
        : <p className="muted small">None yet.</p>}
    </div>
  );

  return (
    <div className="card">
      <h2>Categories</h2>
      {group("expense", "Expenses")}
      {group("income", "Money in")}
      {canEdit && (
        <form className="inline-form" onSubmit={submit}>
          <input value={name} onChange={(e) => { setName(e.target.value); setError(null); }} placeholder="Add a category" aria-label="New category name" maxLength={100} />
          <Select value={kind} onChange={(e) => setKind(e.target.value as Category["kind"])} aria-label="Category kind">
            <option value="expense">Expense</option>
            <option value="income">Money in</option>
          </Select>
          <button className="btn" disabled={busy || !name.trim()}>Add</button>
        </form>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  );
}
