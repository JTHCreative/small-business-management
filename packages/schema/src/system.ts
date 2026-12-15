import { z } from "zod";
import { timestamp } from "./common";

// Everything in this file is written by Cloud Functions only.

export const PROVIDERS = ["square", "etsy", "meta"] as const;

/** businesses/{b}/connections/{provider}. Status only: tokens live in Secret Manager. */
export const connection = z
  .object({
    status: z.enum(["connected", "disconnected", "error", "expired"]),
    accountLabel: z.string().optional(),
    scopes: z.array(z.string()).optional(),
    lastSyncAt: timestamp.optional(),
    lastError: z.string().optional(),
    updatedAt: timestamp,
  })
  .strict();
export type Connection = z.infer<typeof connection>;

/** businesses/{b}/syncRuns/{runId} */
export const syncRun = z.object({
  provider: z.enum(PROVIDERS),
  startedAt: timestamp,
  finishedAt: timestamp.optional(),
  status: z.enum(["running", "succeeded", "failed"]),
  counts: z.record(z.string(), z.number().int()).optional(),
  errors: z.array(z.string()).optional(),
});
export type SyncRun = z.infer<typeof syncRun>;

/** businesses/{b}/assistantThreads/{threadId} */
export const assistantThread = z.object({
  ownerUid: z.string(),
  title: z.string(),
  createdAt: timestamp,
  lastActivityAt: timestamp,
});
export type AssistantThread = z.infer<typeof assistantThread>;

/** businesses/{b}/assistantThreads/{threadId}/messages/{messageId} */
export const assistantMessage = z.object({
  /** Copied from the thread so read rules need no extra lookup. */
  ownerUid: z.string(),
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  toolSummaries: z.array(z.string()).optional(),
  createdAt: timestamp,
});
export type AssistantMessage = z.infer<typeof assistantMessage>;

/** businesses/{b}/stats/{statId}, e.g. daily_2026-12-14 or month_2026-12. */
export const stat = z.object({
  period: z.enum(["daily", "month"]),
  key: z.string(),
  currency: z.string(),
  revenue: z.number().int(),
  refunds: z.number().int().default(0),
  fees: z.number().int(),
  expenses: z.number().int(),
  orderCount: z.number().int(),
  byChannel: z.record(z.string(), z.object({ revenue: z.number().int(), orderCount: z.number().int() })),
  expensesByCategory: z.record(z.string(), z.number().int()).default({}),
  updatedAt: timestamp,
});
export type Stat = z.infer<typeof stat>;

/** businesses/{b}/auditLog/{entryId}: append-only. */
export const auditEntry = z.object({
  actor: z.string(),
  action: z.enum(["create", "update", "delete"]),
  path: z.string(),
  summary: z.string().optional(),
  at: timestamp,
});
export type AuditEntry = z.infer<typeof auditEntry>;
