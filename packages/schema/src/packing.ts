import { z } from "zod";
import { audit } from "./common";

/** The groups every business starts with, one for each kind of product. Other groups apply to products by their tags. */
export const STARTER_PACKING = ["pins", "boards", "stickers"] as const;
export type StarterPacking = (typeof STARTER_PACKING)[number];

/** businesses/{b}/packingGroups/{id}: what packing and posting one item costs, for the products in the group. */
export const packingGroup = z.object({
  name: z.string().min(1).max(100),
  /** In minor units. Left out: the average worked out from the expenses. */
  amount: z.number().int().min(0).optional(),
  /** The inventory tags whose products are in it. Not used by the starter groups, which take the rest of their kind. */
  tagIds: z.array(z.string()).max(30),
  ...audit,
});
export type PackingGroup = z.infer<typeof packingGroup>;
