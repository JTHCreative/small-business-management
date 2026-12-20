import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, serverTimestamp, setDoc, Timestamp } from "firebase/firestore";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export const A = "bizA";
export const B = "bizB";
export const OWNER_A = "ownerA";
export const STAFF_A = "staffA";
export const VIEWER_A = "viewerA";
export const OWNER_B = "ownerB";
export const STRANGER = "stranger";

export async function createEnv(): Promise<RulesTestEnvironment> {
  return initializeTestEnvironment({
    projectId: "demo-sbm",
    firestore: { rules: readFileSync(here("../firestore.rules"), "utf8"), host: "127.0.0.1", port: 8080 },
    storage: { rules: readFileSync(here("../storage.rules"), "utf8"), host: "127.0.0.1", port: 9199 },
  });
}

/** Audit fields as a well-behaved client sends them. */
export const stamp = (uid: string) => ({
  createdBy: uid,
  updatedBy: uid,
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
});
export const restamp = (uid: string) => ({ updatedBy: uid, updatedAt: serverTimestamp() });

const fixed = Timestamp.fromDate(new Date("2026-12-01T12:00:00Z"));
const sys = { createdBy: "system:seed", updatedBy: "system:seed", createdAt: fixed, updatedAt: fixed };

/** Two businesses with members and one document in every collection, written with rules off. */
export async function seedFixtures(env: RulesTestEnvironment): Promise<void> {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const put = (path: string, data: object) => setDoc(doc(db, path), data);

    for (const [b, owner] of [[A, OWNER_A], [B, OWNER_B]] as const) {
      const root = `businesses/${b}`;
      await put(root, { name: `Business ${b}`, currency: "USD", timezone: "America/Los_Angeles", ownerUid: owner, assistant: {}, ...sys });
      await put(`${root}/members/${owner}`, { role: "owner", ...sys });
      await put(`${root}/products/p1`, { name: "Pin", status: "active", source: "manual", ...sys });
      await put(`${root}/variants/v1`, { productId: "p1", sku: "PIN-1", price: 1200, currency: "USD", ...sys });
      await put(`${root}/locations/l1`, { name: "Studio", ...sys });
      await put(`${root}/stockLevels/v1_l1`, { variantId: "v1", locationId: "l1", quantity: 5, reorderPoint: 3, ...sys });
      await put(`${root}/stockMovements/m1`, { variantId: "v1", locationId: "l1", delta: 5, reason: "restock", ...sys });
      await put(`${root}/orders/o1`, { channel: "market", status: "paid", currency: "USD", total: 1200, placedAt: fixed, source: "manual", ...sys });
      await put(`${root}/orders/square_sq1`, { channel: "square", status: "paid", currency: "USD", total: 2400, placedAt: fixed, source: "square", externalId: "sq1", syncedAt: fixed, ...sys });
      await put(`${root}/orders/o1/lines/ln1`, { name: "Pin", quantity: 1, unitPrice: 1200, ...sys });
      await put(`${root}/groups/g1`, { name: "Pins", icon: "pin", ...sys });
      await put(`${root}/events/ev1`, { name: "Craft fair", location: "Town hall", startsAt: fixed, ...sys });
      await put(`${root}/customers/c1`, { name: "Sam Sample", lifetimeSpend: 1200, orderCount: 1, ...sys });
      await put(`${root}/transactions/t1`, { type: "income", amount: 1200, currency: "USD", date: "2026-12-01", ...sys });
      await put(`${root}/transactions/income-o1`, { type: "income", amount: 1200, currency: "USD", date: "2026-12-01", orderId: "o1", channel: "market", auto: true, ...sys });
      await put(`${root}/categories/cat1`, { name: "Sales", kind: "income", ...sys });
      await put(`${root}/partners/pa1`, { name: "Local Shelter", type: "charity", ...sys });
      await put(`${root}/partnerships/ps1`, { partnerId: "pa1", title: "December giving", status: "active", ...sys });
      await put(`${root}/partnerships/ps1/deliverables/d1`, { businessId: b, title: "Send donation", owedBy: "us", done: false, dueOn: "2027-01-05", ...sys });
      await put(`${root}/socialPosts/sp1`, { platform: "instagram", status: "draft", caption: "hello", metrics: { likes: 3 }, ...sys });
      await put(`${root}/campaigns/ca1`, { name: "Holiday", ...sys });
      await put(`${root}/mediaAssets/ma1`, { storagePath: `businesses/${b}/media/a.png`, type: "image", ...sys });
      await put(`${root}/brand/profile`, { colors: { accent: "#bf5249" }, ...sys });
      await put(`${root}/legalDocs/ld1`, { title: "Seller permit", type: "permit", expiresOn: "2027-06-30", ...sys });
      await put(`${root}/connections/square`, { status: "connected", updatedAt: fixed });
      await put(`${root}/syncRuns/r1`, { provider: "square", status: "succeeded", startedAt: fixed });
      await put(`${root}/stats/daily_2026-12-01`, { period: "daily", key: "2026-12-01", revenue: 1200 });
      await put(`${root}/assistantUsage/2026-12`, { month: "2026-12", questions: 3, inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0, updatedAt: fixed });
      await put(`${root}/auditLog/a1`, { actor: owner, action: "create", path: "orders/o1", at: fixed });
      await put(`${root}/dashboards/${owner}`, { layouts: { lg: [{ widgetId: "orders", x: 0, y: 0, w: 4, h: 2 }] }, updatedAt: fixed });
      await put(`${root}/assistantThreads/th_${owner}`, { ownerUid: owner, title: "Sales", createdAt: fixed, lastActivityAt: fixed });
      await put(`${root}/assistantThreads/th_${owner}/messages/msg1`, { ownerUid: owner, role: "user", text: "hi", createdAt: fixed });
      await put(`users/${owner}`, { preferences: { theme: "system" } });
      await put(`users/${owner}/memberships/${b}`, { role: "owner", businessName: `Business ${b}`, updatedAt: fixed });
    }
    await put("allowedEmails/listed@example.com", { note: "test guest" });
    await put(`businesses/${A}/members/${STAFF_A}`, { role: "staff", ...sys });
    await put(`businesses/${A}/members/${VIEWER_A}`, { role: "viewer", ...sys });
    await put(`businesses/${A}/dashboards/${STAFF_A}`, { layouts: { lg: [] }, updatedAt: fixed });
    await put(`businesses/${A}/assistantThreads/th_${STAFF_A}`, { ownerUid: STAFF_A, title: "Stock", createdAt: fixed, lastActivityAt: fixed });
  });
}

/** One readable document per collection under a business, used for sweep tests. */
export const OPERATIONAL = [
  "products/p1", "variants/v1", "locations/l1", "stockLevels/v1_l1", "stockMovements/m1",
  "orders/o1", "orders/o1/lines/ln1", "events/ev1", "groups/g1", "customers/c1", "partners/pa1", "partnerships/ps1",
  "partnerships/ps1/deliverables/d1", "socialPosts/sp1", "campaigns/ca1", "mediaAssets/ma1", "brand/profile",
];
export const RESTRICTED = ["transactions/t1", "categories/cat1", "legalDocs/ld1"];
export const SERVER_ONLY = ["connections/square", "syncRuns/r1", "stats/daily_2026-12-01", "auditLog/a1", "assistantUsage/2026-12"];
/** Readable by staff and owner only. */
export const STAFF_READ = ["transactions/t1", "categories/cat1", "legalDocs/ld1", "stats/daily_2026-12-01"];
export const ROOT_AND_MEMBERS = ["", `members/${OWNER_B}`];
