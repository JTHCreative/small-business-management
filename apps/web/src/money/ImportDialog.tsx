import { useMemo, useState, type ChangeEvent } from "react";
import { getDocs, query, where } from "firebase/firestore";
import type { Transaction } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import { col } from "../data/common";
import { applyPinOrder, saveExpense, type ExpenseCategory } from "../data/expenses";
import { useCatalog } from "../data/inventory";
import { money, parseDay, shortDate } from "../lib/format";
import { explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";
import { Select } from "../ui/Select";
import { importedAmount, isLikelyDuplicate, matchProduct, parseImport, type ImportedExpense } from "./importFile";

type Row = {
  expense: ImportedExpense;
  include: boolean;
  duplicate: boolean;
  /** For a pin order: the inventory product each line is, by line ("" for none). */
  products: string[];
};

const NONE = "";

/**
 * Bring in many expenses from a file at once. Shows every one first: pins are
 * matched to Inventory (and can be changed), and anything that looks already
 * recorded (same day, same amount) is left unticked so nothing is counted twice.
 */
export function ImportDialog({ categories, onClose, onDone }: { categories: ExpenseCategory[]; onClose(): void; onDone(message: string): void }) {
  const user = useUser();
  const { businessId, business } = useBusiness();
  const catalog = useCatalog(businessId);
  const products = useMemo(() => (catalog.status === "ready" ? catalog.data.products.filter((p) => p.status !== "archived").map((p) => ({ id: p.id, name: p.name })) : []), [catalog]);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [fileName, setFileName] = useState("");
  const [updateCosts, setUpdateCosts] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fmt = (n: number) => money(n, business.currency);
  const catName = (id: string) => categories.find((c) => c.id === id)?.name ?? id;

  async function choose(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null); setRows(null); setFileName(file.name);
    const read = parseImport(await file.text());
    if ("error" in read) { setError(read.error); return; }
    setBusy(true);
    try {
      // What is already recorded across the file's dates, to spot anything brought in before.
      const dates = read.expenses.map((x) => x.date).sort();
      const snap = await getDocs(query(col(businessId, "transactions"), where("date", ">=", dates[0]), where("date", "<=", dates[dates.length - 1])));
      const existing = snap.docs.map((d) => d.data() as Transaction).filter((t) => t.type === "expense");
      setRows(read.expenses.map((x) => {
        const duplicate = isLikelyDuplicate(x, existing);
        return {
          expense: x, include: !duplicate, duplicate,
          products: x.pinOrder?.lines.map((l) => (l.productId && products.some((p) => p.id === l.productId) ? l.productId : matchProduct(l.name, products) ?? NONE)) ?? [],
        };
      }));
    } catch (err) {
      setError(explain(err, "Couldn't check what's already recorded. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const chosen = rows?.filter((r) => r.include) ?? [];
  const total = chosen.reduce((n, r) => n + importedAmount(r.expense), 0);
  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs!.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function bringIn() {
    setBusy(true); setError(null);
    let done = 0;
    try {
      for (const r of chosen) {
        setProgress(`Saving ${done + 1} of ${chosen.length}…`);
        const pinOrder = r.expense.pinOrder && {
          ...r.expense.pinOrder,
          lines: r.expense.pinOrder.lines.map((l, k) => {
            const { productId: _ignored, ...rest } = l;
            return r.products[k] ? { ...rest, productId: r.products[k] } : rest;
          }),
        };
        await saveExpense(businessId, user.uid, business.currency, {
          date: r.expense.date, description: r.expense.description, categoryId: r.expense.categoryId, vendor: r.expense.vendor,
          amount: r.expense.amount ?? 0, pinOrder, supply: r.expense.supply,
        });
        if (pinOrder) await applyPinOrder(businessId, user.uid, pinOrder, updateCosts);
        done++;
      }
      onDone(`Brought in ${done} expense${done === 1 ? "" : "s"}, ${fmt(total)} in all.`);
    } catch (err) {
      setError(`${explain(err, "Something went wrong.")} ${done} of ${chosen.length} were saved; choosing the file again leaves those unticked.`);
      setBusy(false); setProgress(null);
    }
  }

  return (
    <Dialog title="Import expenses" onClose={busy ? () => undefined : onClose}>
      <div className="import-dialog">
        <p className="muted small">Choose an expenses file. Nothing is saved until you check the list and press Import.</p>
        <label className="btn import-file">
          {fileName ? "Choose another file" : "Choose a file"}
          <input type="file" accept=".json,application/json" onChange={choose} disabled={busy} className="sr-only" />
        </label>
        {fileName && <span className="muted small"> {fileName}</span>}
        {error && <p className="form-error" role="alert">{error}</p>}

        {rows && (
          <>
            <div className="import-list">
              <table className="table">
                <thead><tr><th className="narrow"><span className="sr-only">Import</span></th><th>Date</th><th>What</th><th>Category</th><th className="right">Amount</th></tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} className={r.include ? undefined : "muted"}>
                      <td className="narrow"><input type="checkbox" aria-label={`Import ${r.expense.description}`} checked={r.include} disabled={busy} onChange={() => setRow(i, { include: !r.include })} /></td>
                      <td>{shortDate(parseDay(r.expense.date))}</td>
                      <td>
                        <div>{r.expense.description}{r.expense.vendor && <span className="row-sub"> · {r.expense.vendor}</span>}</div>
                        {r.duplicate && <div className="small import-dup">Looks already recorded (same day and amount), so it's unticked.</div>}
                        {r.expense.source && <div className="muted small">{r.expense.source}</div>}
                        {r.expense.supply && <div className="muted small">{r.expense.supply.units} {r.expense.supply.unitName ? `${r.expense.supply.unitName}s` : "units"}</div>}
                        {r.expense.pinOrder && (
                          <ul className="import-pins">
                            {r.expense.pinOrder.lines.map((l, k) => (
                              <li key={k}>
                                <span>{l.quantity} × {l.name}</span>
                                <Select look="inline" aria-label={`Inventory pin for ${l.name}`} value={r.products[k]} disabled={busy}
                                  onChange={(e) => setRow(i, { products: r.products.map((p, j) => (j === k ? e.target.value : p)) })}>
                                  <option value={NONE}>Not in Inventory</option>
                                  {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                                </Select>
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td>{catName(r.expense.categoryId)}</td>
                      <td className="right num">{fmt(importedAmount(r.expense))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.some((r) => r.expense.pinOrder) && (
              <label className="check-row">
                <input type="checkbox" checked={updateCosts} disabled={busy} onChange={(e) => setUpdateCosts(e.target.checked)} />
                Also set each matched pin's cost in Inventory to its cost per pin (each matched pin gets its order's manufacturer either way)
              </label>
            )}
            <p className="order-total"><span>{chosen.length} of {rows.length} ticked</span><strong className="num">{fmt(total)}</strong></p>
          </>
        )}

        <div className="dialog-actions">
          {progress && <span className="muted small" role="status">{progress}</span>}
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={bringIn} disabled={busy || chosen.length === 0}>{busy && progress ? "Importing…" : `Import ${chosen.length || ""}`.trim()}</button>
        </div>
      </div>
    </Dialog>
  );
}
