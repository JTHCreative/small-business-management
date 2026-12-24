import { z } from "zod";
import { audit } from "./common";

/** What a goal can count: items or orders sold, money taken, money kept, or the share of sales kept. */
export const GOAL_METRICS = ["itemsSold", "orders", "sales", "profit", "margin"] as const;
export type GoalMetric = (typeof GOAL_METRICS)[number];
export const GOAL_EVERY = ["month", "year"] as const;
export type GoalEvery = (typeof GOAL_EVERY)[number];

/** businesses/{b}/goals/{every}_{metric}: a target for every month or every year. At most one of each. */
export const goal = z.object({
  metric: z.enum(GOAL_METRICS),
  every: z.enum(GOAL_EVERY),
  /** A count, an amount in minor units (sales, profit), or a whole percentage under 100 (margin). */
  target: z.number().int().positive(),
  ...audit,
}).refine((g) => g.metric !== "margin" || g.target < 100, "a percentage must be under 100");
export type Goal = z.infer<typeof goal>;
export const goalId = (every: GoalEvery, metric: GoalMetric) => `${every}_${metric}`;
