import { z } from "zod";
import { audit, currency, timestamp } from "./common";

export const THEMES = ["system", "light", "dark"] as const;
/** storybook (default): Garamond headings, Inter for text and figures. modern: Inter throughout.
 *  classic: Garamond for words, Inter for figures. friendly: DM Sans. */
export const FONTS = ["storybook", "modern", "classic", "friendly"] as const;
export type FontChoice = (typeof FONTS)[number];
/** Colour themes. classic (default): cream, ink and balloon red. clean: white and charcoal.
 *  forest: deep green. ocean: deep blue. fireplace: charcoal and ember red. Each has a light and a dark side. */
export const PALETTES = ["classic", "clean", "forest", "ocean", "fireplace"] as const;
export type PaletteChoice = (typeof PALETTES)[number];
export const ROLES = ["owner", "staff", "viewer"] as const;
export const role = z.enum(ROLES);
export type Role = z.infer<typeof role>;

/** users/{uid} */
export const user = z.object({
  displayName: z.string().optional(),
  lastBusinessId: z.string().optional(),
  preferences: z.object({ theme: z.enum(THEMES).default("system"), font: z.enum(FONTS).default("storybook"), palette: z.enum(PALETTES).default("classic"),
    /** The person's order for the menu, as page paths; pages it leaves out follow in the usual order. */
    navOrder: z.array(z.string().max(64)).max(30).optional() }).default({}),
});
export type User = z.infer<typeof user>;

/** users/{uid}/memberships/{businessId} (server-written mirror) */
export const membership = z.object({
  role,
  businessName: z.string(),
  updatedAt: timestamp,
});
export type Membership = z.infer<typeof membership>;

/** businesses/{businessId} */
export const business = z.object({
  name: z.string().min(1).max(200),
  currency,
  timezone: z.string().min(1).max(64),
  /** Primary owner. Their membership cannot be removed or demoted by a client. */
  ownerUid: z.string(),
  /** Running costs the owner sets, used where the books alone can't say (what each pin costs to send out). */
  costs: z.object({
    /** Packing and postage for each pin sold (backing card, bag, mailer, filler, label, cards, and postage you pay), in minor units. */
    packingPerPin: z.number().int().min(0).optional(),
  }).optional(),
  assistant: z
    .object({
      name: z.string().optional(),
      avatarPath: z.string().optional(),
      tone: z.string().optional(),
      /** Questions allowed per calendar month. Owner-set; defaults to ASSISTANT_DEFAULT_MONTHLY_LIMIT. */
      monthlyQuestionLimit: z.number().int().min(0).optional(),
    })
    .default({}),
  ...audit,
});
export type Business = z.infer<typeof business>;

/** businesses/{b}/members/{uid} */
export const member = z.object({
  role,
  displayName: z.string().optional(),
  email: z.string().optional(),
  ...audit,
});
export type Member = z.infer<typeof member>;

export const BREAKPOINTS = ["lg", "md", "sm"] as const;
export const MAX_WIDGETS = 40;

export const widgetPlacement = z
  .object({
    widgetId: z.string().min(1),
    x: z.number().int().min(0),
    y: z.number().int().min(0),
    w: z.number().int().min(1),
    h: z.number().int().min(1),
  })
  .strict();
export type WidgetPlacement = z.infer<typeof widgetPlacement>;

const layout = z.array(widgetPlacement).max(MAX_WIDGETS);

/** businesses/{b}/dashboards/{uid}: one person's Home layout. */
export const dashboard = z
  .object({
    layouts: z.object({ lg: layout.optional(), md: layout.optional(), sm: layout.optional() }).strict(),
    settings: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
    updatedAt: timestamp,
  })
  .strict();
export type Dashboard = z.infer<typeof dashboard>;
