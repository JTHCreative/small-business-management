import { useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { GOAL_METRICS, type Goal, type GoalEvery, type GoalMetric, type Totals } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { createGoal, deleteGoal, goalActual, GOAL_LABEL, goalUnit, updateGoal } from "../data/goals";
import { periodLabel, type Period } from "../data/money";
import { money } from "../lib/format";
import { moneyInput, parseCount, parseMoney } from "../lib/money";
import { Field, explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";
import { Select } from "../ui/Select";

/** The business's goals for a month or a year, and how far along the one being looked at is. Owners set them. */
export function GoalsCard({ goals, period, totals, itemsSold }: { goals: WithId<Goal>[]; period: Period; totals: Totals; itemsSold: number }) {
  const { business, role } = useBusiness();
  const isOwner = hasRole(role, "owner");
  const [editing, setEditing] = useState<WithId<Goal> | "new" | null>(null);
  const shown = GOAL_METRICS.flatMap((m) => goals.filter((g) => g.every === period.kind && g.metric === m));
  const free = GOAL_METRICS.filter((m) => !shown.some((g) => g.metric === m));
  const show = (m: GoalMetric, n: number) => {
    const unit = goalUnit(m);
    return unit === "money" ? money(n, business.currency) : unit === "percent" ? `${Math.round(n)}%` : n.toLocaleString();
  };
  return (
    <div className="card">
      <div className="card-head">
        <h2>Your goals</h2>
        {isOwner && free.length > 0 && <button className="btn btn-sm" onClick={() => setEditing("new")}><Plus size={14} aria-hidden /> Add goal</button>}
      </div>
      {shown.length === 0 ? (
        <p className="muted">No goals for {period.kind === "month" ? "each month" : "each year"} yet.{isOwner ? " Add one, like items sold or profit." : " An owner can add them."}</p>
      ) : (
        <ul className="goals">
          {shown.map((g) => {
            const actual = goalActual(g.metric, totals, itemsSold);
            const share = Math.max(0, Math.min(1, (actual ?? 0) / g.target));
            const met = actual !== undefined && actual >= g.target;
            return (
              <li key={g.id}>
                <div className="goal-line">
                  <strong>{GOAL_LABEL[g.metric]}</strong>
                  <span className="num">{actual === undefined ? "No sales yet" : show(g.metric, actual)} <span className="muted">of {show(g.metric, g.target)}</span></span>
                  {isOwner && <button className="linklike small" onClick={() => setEditing(g)} aria-label={`Change the ${GOAL_LABEL[g.metric].toLowerCase()} goal`}>Change</button>}
                </div>
                <div className="goal-track" role="progressbar" aria-label={GOAL_LABEL[g.metric]} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(share * 100)}>
                  <span className={met ? "met" : ""} style={{ width: `${share * 100}%` }} />
                </div>
                <small className="muted">{met ? "Goal reached" : `${Math.floor(share * 100)}% of the way`} in {periodLabel(period)}</small>
              </li>
            );
          })}
        </ul>
      )}
      {editing && <GoalDialog goal={editing === "new" ? undefined : editing} every={period.kind} free={free} onClose={() => setEditing(null)} />}
    </div>
  );
}

const HINT: Record<GoalMetric, string> = {
  itemsSold: "Also used below: running costs are shared across this many items.",
  orders: "How many orders you want to make.",
  sales: "Money taken, before any costs.",
  profit: "What's left after refunds, platform fees and expenses.",
  margin: "The percentage of each sale to keep as profit. The suggested prices below aim for it.",
};

function GoalDialog({ goal, every, free, onClose }: { goal?: WithId<Goal>; every: GoalEvery; free: GoalMetric[]; onClose(): void }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [metric, setMetric] = useState<GoalMetric>(goal?.metric ?? free[0]);
  const unit = goalUnit(metric);
  const [text, setText] = useState(goal ? (unit === "money" ? moneyInput(goal.target) : String(goal.target)) : "");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = unit === "money" ? parseMoney(text) : parseCount(text.replace(/\s*%$/, ""));
  const problem = !value ? (unit === "money" ? "Type an amount above zero, like 500" : "Type a whole number above zero")
    : unit === "percent" && value >= 100 ? "Type a percentage below 100" : null;

  async function run(action: () => Promise<void>, fallback: string) {
    setBusy(true); setError(null);
    try { await action(); onClose(); }
    catch (e) { setError(explain(e, fallback)); setBusy(false); }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    setShow(true);
    if (problem) return;
    void run(() => (goal ? updateGoal(businessId, user.uid, every, metric, value!) : createGoal(businessId, user.uid, { metric, every, target: value! })), "Couldn't save the goal. Try again.");
  }
  return (
    <Dialog title={goal ? "Change goal" : `Add a goal for every ${every}`} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        {!goal && (
          <Field label="Goal">
            <Select value={metric} onChange={(e) => { setMetric(e.target.value as GoalMetric); setShow(false); }}>
              {free.map((m) => <option key={m} value={m}>{GOAL_LABEL[m]}</option>)}
            </Select>
          </Field>
        )}
        <Field label={`${GOAL_LABEL[metric]}${unit === "percent" ? " (%)" : ""}, every ${every}`} hint={HINT[metric]} error={show ? problem : null}>
          <input inputMode={unit === "money" ? "decimal" : "numeric"} value={text} onChange={(e) => setText(e.target.value)} placeholder={unit === "money" ? "500.00" : unit === "percent" ? "60" : "100"} autoFocus />
        </Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          {goal && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => run(() => deleteGoal(businessId, goal.id), "Couldn't remove the goal. Try again.")}>Remove</button>}
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Dialog>
  );
}
