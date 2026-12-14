import { z } from "zod";
import { audit, currency, day, money, synced, timestamp } from "./common";

export const PARTNER_TYPES = ["sponsor", "charity", "wholesaler", "collaborator", "supplier", "other"] as const;

/** businesses/{b}/partners/{partnerId} */
export const partner = z.object({
  name: z.string().min(1).max(200),
  type: z.enum(PARTNER_TYPES),
  contactName: z.string().optional(),
  contactEmail: z.string().optional(),
  notes: z.string().optional(),
  ...synced,
  ...audit,
});
export type Partner = z.infer<typeof partner>;

export const PARTNERSHIP_STATUSES = ["proposed", "active", "completed", "cancelled"] as const;

/** businesses/{b}/partnerships/{partnershipId} */
export const partnership = z
  .object({
    partnerId: z.string(),
    title: z.string().min(1).max(200),
    status: z.enum(PARTNERSHIP_STATUSES),
    terms: z.string().optional(),
    value: money.optional(),
    currency: currency.optional(),
    startsOn: day.optional(),
    endsOn: day.optional(),
    ...synced,
    ...audit,
  })
  .refine((p) => p.value === undefined || p.currency !== undefined, "currency is required when value is set");
export type Partnership = z.infer<typeof partnership>;

/** businesses/{b}/partnerships/{partnershipId}/deliverables/{deliverableId} */
export const deliverable = z.object({
  /** Repeated from the path so the cross-partnership "due soon" query can be secured. */
  businessId: z.string(),
  title: z.string().min(1).max(300),
  owedBy: z.enum(["us", "partner"]),
  done: z.boolean(),
  dueOn: day,
  ...synced,
  ...audit,
});
export type Deliverable = z.infer<typeof deliverable>;

export const PLATFORMS = ["instagram", "facebook", "tiktok", "pinterest", "other"] as const;
export const POST_STATUSES = ["idea", "draft", "scheduled", "published"] as const;

/** businesses/{b}/socialPosts/{postId} */
export const socialPost = z.object({
  platform: z.enum(PLATFORMS),
  status: z.enum(POST_STATUSES),
  caption: z.string().max(5000),
  assetIds: z.array(z.string()).optional(),
  campaignId: z.string().optional(),
  scheduledFor: timestamp.optional(),
  /** Server-written engagement numbers from the platform. */
  metrics: z.record(z.string(), z.number()).optional(),
  ...synced,
  ...audit,
});
export type SocialPost = z.infer<typeof socialPost>;

/** businesses/{b}/campaigns/{campaignId} */
export const campaign = z.object({
  name: z.string().min(1).max(200),
  startsOn: day.optional(),
  endsOn: day.optional(),
  ...synced,
  ...audit,
});
export type Campaign = z.infer<typeof campaign>;

/** businesses/{b}/mediaAssets/{assetId} */
export const mediaAsset = z.object({
  storagePath: z.string().regex(/^businesses\/[^/]+\/.+/),
  type: z.enum(["image", "video", "document"]),
  tags: z.array(z.string()).optional(),
  width: z.number().int().optional(),
  height: z.number().int().optional(),
  usageRights: z.string().optional(),
  ...synced,
  ...audit,
});
export type MediaAsset = z.infer<typeof mediaAsset>;

/** businesses/{b}/brand/profile */
export const brand = z.object({
  colors: z.record(z.string(), z.string()).optional(),
  fonts: z.record(z.string(), z.string()).optional(),
  logoAssetIds: z.array(z.string()).optional(),
  voice: z.string().optional(),
  ...audit,
});
export type Brand = z.infer<typeof brand>;

export const LEGAL_TYPES = ["contract", "license", "permit", "insurance", "tax", "policy", "other"] as const;

/** businesses/{b}/legalDocs/{docId} */
export const legalDoc = z.object({
  title: z.string().min(1).max(300),
  type: z.enum(LEGAL_TYPES),
  parties: z.array(z.string()).optional(),
  storagePath: z.string().regex(/^businesses\/[^/]+\/legal\/.+/).optional(),
  effectiveOn: day.optional(),
  expiresOn: day.optional(),
  /** How many days before expiresOn to remind. */
  reminderDays: z.number().int().optional(),
  ...audit,
});
export type LegalDoc = z.infer<typeof legalDoc>;
