import { useMemo } from "react";
import { deleteDoc, setDoc, updateDoc } from "firebase/firestore";
import { goalId, kept, type Goal, type GoalEvery, type GoalMetric, type Totals } from "@sbm/schema";
import type { Async } from "../lib/useAsync";
import { col, onCreate, onUpdate, ref, type WithId } from "./common";
import { useLiveQuery } from "./useLive";

export const GOAL_LABEL: Record<GoalMetric, string> = {
  itemsSold: "Items sold", orders: "Orders", sales: "Sales", profit: "Profit", margin: "Profit from each sale",
};
export type GoalUnit = "count" | "money" | "percent";
export const goalUnit = (m: GoalMetric): GoalUnit => (m === "sales" || m === "profit" ? "money" : m === "margin" ? "percent" : "count");

export function useGoals(businessId: string): Async<WithId<Goal>[]> {
  const goals = useLiveQuery<Goal>(() => col(businessId, "goals"), [businessId]);
  return useMemo(() => (goals.status === "ready" ? { status: "ready", data: goals.data.filter((g) => !g.deletedAt) } as const : goals), [goals]);
}

export async function createGoal(businessId: string, uid: string, g: Pick<Goal, "metric" | "every" | "target">) {
  await setDoc(ref(businessId, "goals", goalId(g.every, g.metric)), { metric: g.metric, every: g.every, target: g.target, ...onCreate(uid) });
}
export async function updateGoal(businessId: string, uid: string, every: GoalEvery, metric: GoalMetric, target: number) {
  await updateDoc(ref(businessId, "goals", goalId(every, metric)), { target, ...onUpdate(uid) });
}
export const deleteGoal = (businessId: string, id: string) => deleteDoc(ref(businessId, "goals", id));

/** Where a goal stands, in its own unit. A share of sales has no answer until there is a sale. */
export function goalActual(metric: GoalMetric, totals: Totals, itemsSold: number): number | undefined {
  switch (metric) {
    case "itemsSold": return itemsSold;
    case "orders": return totals.orderCount;
    case "sales": return totals.revenue;
    case "profit": return kept(totals);
    case "margin": return totals.revenue > 0 ? (kept(totals) / totals.revenue) * 100 : undefined;
  }
}

/** The target for a metric, for this kind of period, or for the other kind when it's a rate that suits both. */
export function targetFor(goals: Pick<Goal, "metric" | "every" | "target">[], metric: GoalMetric, every: GoalEvery): number | undefined {
  const own = goals.filter((g) => g.metric === metric);
  return (own.find((g) => g.every === every) ?? (metric === "margin" ? own[0] : undefined))?.target;
}
