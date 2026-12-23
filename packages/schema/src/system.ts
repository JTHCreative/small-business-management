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
    /** Etsy: "preview" while looking before importing, "import" once importing is on. */
    mode: z.enum(["preview", "import"]).optional(),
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
  reason: z.string().optional(),
  mode: z.enum(["preview", "import"]).optional(),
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

export const ASSISTANT_STATUSES = ["thinking", "writing", "done", "error"] as const;

/** Longest question the assistant accepts, in characters. */
export const ASSISTANT_MAX_QUESTION = 2000;
/** Questions a business may ask per calendar month unless its own limit says otherwise. */
export const ASSISTANT_DEFAULT_MONTHLY_LIMIT = 300;

/** businesses/{b}/assistantUsage/{YYYY-MM}: what the assistant cost this business this month. Server-written. */
export const assistantUsage = z.object({
  month: z.string(),
  questions: z.number().int(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  cacheReadTokens: z.number().int(),
  cacheWriteTokens: z.number().int(),
  /** Web searches made while finding events. Absent until the first one. */
  webSearches: z.number().int().optional(),
  updatedAt: timestamp,
});
export type AssistantUsage = z.infer<typeof assistantUsage>;

/**
 * Rough cost in US cents, from published per-token prices for the model the
 * assistant uses. An estimate for the owner's benefit, not a bill.
 */
export function estimateAssistantCostCents(u: Pick<AssistantUsage, "inputTokens" | "outputTokens" | "cacheReadTokens" | "cacheWriteTokens" | "webSearches">): number {
  const perMillion = { input: 400, output: 2000, cacheRead: 20, cacheWrite: 500 }; // cents per million tokens
  const perSearch = 1; // cents: $10 per 1,000 web searches
  return Math.round((u.inputTokens * perMillion.input + u.outputTokens * perMillion.output
    + u.cacheReadTokens * perMillion.cacheRead + u.cacheWriteTokens * perMillion.cacheWrite) / 1_000_000 + (u.webSearches ?? 0) * perSearch);
}

/** businesses/{b}/assistantThreads/{threadId}/messages/{messageId} */
export const assistantMessage = z.object({
  /** Copied from the thread so read rules need no extra lookup. */
  ownerUid: z.string(),
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  /** Assistant messages only. The reply is written into `text` as it arrives. */
  status: z.enum(ASSISTANT_STATUSES).optional(),
  /** Short notes on what was looked up, e.g. "Checked December's money". */
  toolSummaries: z.array(z.string()).optional(),
  /** Set with status "error": why there is no answer, in words a person can act on. */
  error: z.string().optional(),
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
