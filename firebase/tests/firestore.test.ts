import { GROUP_ICONS } from "@sbm/schema";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertFails, assertSucceeds, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import {
  addDoc, collection, collectionGroup, deleteDoc, deleteField, doc, getDoc, getDocs, query, serverTimestamp, setDoc,
  Timestamp, updateDoc, where, writeBatch,
} from "firebase/firestore";
import {
  A, B, OPERATIONAL, OWNER_A, OWNER_B, RESTRICTED, SERVER_ONLY, STAFF_A, STAFF_READ, STRANGER, VIEWER_A,
  createEnv, restamp, seedFixtures, stamp,
} from "./helpers";

let env: RulesTestEnvironment;
const as = (uid: string) => env.authenticatedContext(uid).firestore();
/** Signed in with an email address, confirmed unless said otherwise. */
const withEmail = (uid: string, email: string, verified = true) =>
  env.authenticatedContext(uid, { email, email_verified: verified }).firestore();
const LISTED = "listed@example.com";
const anon = () => env.unauthenticatedContext().firestore();
const inA = (p: string) => (p ? `businesses/${A}/${p}` : `businesses/${A}`);
const inB = (p: string) => (p ? `businesses/${B}/${p}` : `businesses/${B}`);
const ALL = ["", `members/${OWNER_B}`, ...OPERATIONAL, ...RESTRICTED, ...SERVER_ONLY, `dashboards/${OWNER_B}`,
  `assistantThreads/th_${OWNER_B}`, `assistantThreads/th_${OWNER_B}/messages/msg1`];

beforeAll(async () => { env = await createEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seedFixtures(env); });

const newOrder = (uid: string, extra: object = {}) => ({
  channel: "market", status: "open", currency: "USD", total: 1500, placedAt: Timestamp.now(), ...stamp(uid), ...extra,
});

describe("1. signed-out users", () => {
  it("can read nothing", async () => {
    for (const p of ALL) await assertFails(getDoc(doc(anon(), inB(p))));
    await assertFails(getDoc(doc(anon(), `users/${OWNER_A}`)));
    await assertFails(getDocs(collection(anon(), inA("orders"))));
    await assertFails(getDocs(collection(anon(), "businesses")));
  });
  it("can write nothing", async () => {
    await assertFails(setDoc(doc(anon(), inA("products/x")), { name: "x", status: "draft" }));
  });
});

describe("2. tenant isolation", () => {
  for (const who of [OWNER_A, STAFF_A, VIEWER_A, STRANGER]) {
    it(`${who} cannot read any document in business B`, async () => {
      for (const p of ALL) await assertFails(getDoc(doc(as(who), inB(p))));
    });
    it(`${who} cannot list any collection in business B`, async () => {
      for (const c of ["members", "products", "orders", "events", "groups", "goals", "packingGroups", "customers", "transactions", "legalDocs", "connections",
        "stats", "auditLog", "dashboards", "assistantThreads", "socialPosts", "mediaAssets", "stockLevels"]) {
        await assertFails(getDocs(collection(as(who), inB(c))));
      }
    });
  }
  it("owner of A cannot write into business B", async () => {
    const db = as(OWNER_A);
    await assertFails(setDoc(doc(db, inB("products/x")), { name: "x", status: "draft", ...stamp(OWNER_A) }));
    await assertFails(setDoc(doc(db, inB("orders/x")), newOrder(OWNER_A)));
    await assertFails(updateDoc(doc(db, inB("products/p1")), { name: "hacked", ...restamp(OWNER_A) }));
    await assertFails(deleteDoc(doc(db, inB("products/p1"))));
    await assertFails(setDoc(doc(db, inB(`members/${OWNER_A}`)), { role: "owner", ...stamp(OWNER_A) }));
    await assertFails(updateDoc(doc(db, inB("")), { name: "hacked", ...restamp(OWNER_A) }));
    await assertFails(setDoc(doc(db, inB("transactions/x")),
      { type: "income", amount: 1, currency: "USD", date: "2026-12-01", ...stamp(OWNER_A) }));
  });
  it("collection group queries cannot cross tenants", async () => {
    const db = as(OWNER_A);
    // Unfiltered: would span every business.
    await assertFails(getDocs(collectionGroup(db, "deliverables")));
    // Filtered to someone else's business.
    await assertFails(getDocs(query(collectionGroup(db, "deliverables"), where("businessId", "==", B))));
    // Other collection groups have no group rule at all.
    for (const g of ["orders", "members", "variants", "lines", "messages", "transactions"]) {
      await assertFails(getDocs(collectionGroup(db, g)));
    }
    // Filtered to their own business: allowed, and returns only their own.
    const own = await assertSucceeds(
      getDocs(query(collectionGroup(db, "deliverables"), where("businessId", "==", A), where("done", "==", false))));
    expect(own.docs.map((d) => d.ref.path)).toEqual([inA("partnerships/ps1/deliverables/d1")]);
  });
  it("a deliverable cannot claim another business's id", async () => {
    await assertFails(setDoc(doc(as(OWNER_A), inA("partnerships/ps1/deliverables/x")),
      { businessId: B, title: "t", owedBy: "us", done: false, dueOn: "2027-01-01", ...stamp(OWNER_A) }));
  });
  it("a stranger cannot join a business by writing their own member document", async () => {
    await assertFails(setDoc(doc(as(STRANGER), inA(`members/${STRANGER}`)), { role: "owner", ...stamp(STRANGER) }));
    await assertFails(setDoc(doc(as(STRANGER), inA(`members/${STRANGER}`)), { role: "viewer", ...stamp(STRANGER) }));
  });
});

describe("3. viewer", () => {
  it("can read operational data", async () => {
    for (const p of ["", `members/${OWNER_A}`, ...OPERATIONAL]) await assertSucceeds(getDoc(doc(as(VIEWER_A), inA(p))));
    await assertSucceeds(getDocs(collection(as(VIEWER_A), inA("orders"))));
  });
  it("cannot write operational data", async () => {
    const db = as(VIEWER_A);
    await assertFails(setDoc(doc(db, inA("products/x")), { name: "x", status: "draft", ...stamp(VIEWER_A) }));
    await assertFails(updateDoc(doc(db, inA("products/p1")), { name: "y", ...restamp(VIEWER_A) }));
    await assertFails(deleteDoc(doc(db, inA("products/p1"))));
    await assertFails(setDoc(doc(db, inA("orders/x")), newOrder(VIEWER_A)));
    await assertFails(setDoc(doc(db, inA("stockMovements/x")),
      { variantId: "v1", locationId: "l1", delta: -1, reason: "sale", ...stamp(VIEWER_A) }));
  });
  it("cannot read transactions, categories, legal docs or financial totals", async () => {
    for (const p of STAFF_READ) await assertFails(getDoc(doc(as(VIEWER_A), inA(p))));
    await assertFails(getDocs(collection(as(VIEWER_A), inA("stats"))));
    await assertFails(getDocs(collection(as(VIEWER_A), inA("transactions"))));
    await assertFails(getDocs(collection(as(VIEWER_A), inA("legalDocs"))));
  });
  it("cannot read the audit log", async () => {
    await assertFails(getDoc(doc(as(VIEWER_A), inA("auditLog/a1"))));
  });
  it("only the owner sees what the assistant has cost", async () => {
    await assertFails(getDoc(doc(as(VIEWER_A), inA("assistantUsage/2026-12"))));
    await assertFails(getDoc(doc(as(STAFF_A), inA("assistantUsage/2026-12"))));
    await assertSucceeds(getDoc(doc(as(OWNER_A), inA("assistantUsage/2026-12"))));
    await assertFails(getDoc(doc(as(OWNER_A), inB("assistantUsage/2026-12"))));
  });
});

describe("4. staff", () => {
  it("can write operational data", async () => {
    const db = as(STAFF_A);
    await assertSucceeds(setDoc(doc(db, inA("products/x")), { name: "New pin", status: "draft", ...stamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(db, inA("products/p1")), { name: "Renamed", ...restamp(STAFF_A) }));
    await assertSucceeds(setDoc(doc(db, inA("orders/x")), newOrder(STAFF_A)));
    await assertSucceeds(setDoc(doc(db, inA("orders/x/lines/1")),
      { name: "Pin", quantity: 2, unitPrice: 750, ...stamp(STAFF_A) }));
    await assertSucceeds(setDoc(doc(db, inA("customers/x")), { name: "Pat Example", ...stamp(STAFF_A) }));
    await assertSucceeds(setDoc(doc(db, inA("variants/v9")), { productId: "p1", sku: "PIN-9", price: 1200, currency: "USD", ...stamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(db, inA("variants/v9")), { locationId: "studio", ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(db, inA("variants/v9")), { locationId: 5, ...restamp(STAFF_A) }));
    await assertFails(setDoc(doc(db, inA("variants/v10")), { sku: "PIN-10", price: 1200, currency: "USD", ...stamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(db, inA("orders/o1")), { notes: "Gift wrap", ...restamp(STAFF_A) }));
    await assertFails(setDoc(doc(db, inA("products/p1/variants/old")), { productId: "p1", sku: "X", price: 1, currency: "USD", ...stamp(STAFF_A) }));
    await assertSucceeds(setDoc(doc(db, inA("stockLevels/v9_l1")),
      { variantId: "v9", locationId: "l1", quantity: 10, ...stamp(STAFF_A) }));
    await assertSucceeds(setDoc(doc(db, inA("socialPosts/x")),
      { platform: "instagram", status: "idea", caption: "", ...stamp(STAFF_A) }));
    await assertSucceeds(setDoc(doc(db, inA("partnerships/ps1/deliverables/x")),
      { businessId: A, title: "Post recap", owedBy: "us", done: false, dueOn: "2027-01-10", ...stamp(STAFF_A) }));
    await assertSucceeds(setDoc(doc(db, inA("mediaAssets/x")),
      { storagePath: `businesses/${A}/media/x.png`, type: "image", ...stamp(STAFF_A) }));
  });
  it("can soft-delete but not hard-delete", async () => {
    const db = as(STAFF_A);
    await assertSucceeds(updateDoc(doc(db, inA("products/p1")), { deletedAt: serverTimestamp(), ...restamp(STAFF_A) }));
    await assertFails(deleteDoc(doc(db, inA("products/p1"))));
    await assertSucceeds(deleteDoc(doc(as(OWNER_A), inA("products/p1"))));
  });
  it("can read and create transactions but not edit or delete them", async () => {
    const db = as(STAFF_A);
    await assertSucceeds(getDoc(doc(db, inA("transactions/t1"))));
    await assertSucceeds(setDoc(doc(db, inA("transactions/x")),
      { type: "expense", amount: 4200, currency: "USD", date: "2026-12-02", description: "Mailers", ...stamp(STAFF_A) }));
    await assertFails(updateDoc(doc(db, inA("transactions/t1")), { amount: 1, ...restamp(STAFF_A) }));
    await assertFails(deleteDoc(doc(db, inA("transactions/t1"))));
  });
  it("cannot edit members, connections, categories or legal docs", async () => {
    const db = as(STAFF_A);
    await assertFails(setDoc(doc(db, inA(`members/${STRANGER}`)), { role: "viewer", ...stamp(STAFF_A) }));
    await assertFails(updateDoc(doc(db, inA(`members/${STAFF_A}`)), { role: "owner", ...restamp(STAFF_A) }));
    await assertFails(deleteDoc(doc(db, inA(`members/${VIEWER_A}`))));
    await assertFails(setDoc(doc(db, inA("connections/etsy")), { status: "connected" }));
    await assertFails(setDoc(doc(db, inA("categories/x")), { name: "x", kind: "expense", ...stamp(STAFF_A) }));
    await assertFails(setDoc(doc(db, inA("legalDocs/x")), { title: "x", type: "contract", ...stamp(STAFF_A) }));
    await assertFails(updateDoc(doc(db, inA("legalDocs/ld1")), { title: "y", ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(db, inA("")), { name: "Renamed", ...restamp(STAFF_A) }));
  });
  it("cannot change or remove stock movements", async () => {
    await assertSucceeds(setDoc(doc(as(STAFF_A), inA("stockMovements/x")),
      { variantId: "v1", locationId: "l1", delta: -1, reason: "sale", ...stamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(STAFF_A), inA("stockMovements/m1")), { delta: 99, ...restamp(STAFF_A) }));
    await assertFails(deleteDoc(doc(as(OWNER_A), inA("stockMovements/m1"))));
  });
});

describe("5. owner and membership", () => {
  it("can add, change and remove members", async () => {
    const db = as(OWNER_A);
    await assertSucceeds(setDoc(doc(db, inA("members/newbie")), { role: "viewer", ...stamp(OWNER_A) }));
    await assertSucceeds(updateDoc(doc(db, inA("members/newbie")), { role: "staff", ...restamp(OWNER_A) }));
    await assertSucceeds(deleteDoc(doc(db, inA("members/newbie"))));
    await assertFails(setDoc(doc(db, inA("members/bad")), { role: "admin", ...stamp(OWNER_A) }));
  });
  it("can manage money and legal documents", async () => {
    const db = as(OWNER_A);
    await assertSucceeds(updateDoc(doc(db, inA("transactions/t1")), { amount: 1300, ...restamp(OWNER_A) }));
    await assertSucceeds(setDoc(doc(db, inA("legalDocs/x")),
      { title: "Lease", type: "contract", storagePath: `businesses/${A}/legal/lease.pdf`, ...stamp(OWNER_A) }));
    await assertFails(setDoc(doc(db, inA("legalDocs/y")),
      { title: "Lease", type: "contract", storagePath: `businesses/${B}/legal/lease.pdf`, ...stamp(OWNER_A) }));
    await assertSucceeds(getDoc(doc(db, inA("auditLog/a1"))));
  });
  it("cannot remove or demote the last owner", async () => {
    const db = as(OWNER_A);
    await assertFails(deleteDoc(doc(db, inA(`members/${OWNER_A}`))));
    await assertFails(updateDoc(doc(db, inA(`members/${OWNER_A}`)), { role: "staff", ...restamp(OWNER_A) }));
    await assertFails(updateDoc(doc(db, inA("")), { ownerUid: STAFF_A, ...restamp(OWNER_A) }));
    await assertFails(deleteDoc(doc(db, inA(""))));
  });
  it("a second owner still cannot remove the primary owner", async () => {
    await assertSucceeds(updateDoc(doc(as(OWNER_A), inA(`members/${STAFF_A}`)), { role: "owner", ...restamp(OWNER_A) }));
    await assertFails(deleteDoc(doc(as(STAFF_A), inA(`members/${OWNER_A}`))));
    await assertFails(updateDoc(doc(as(STAFF_A), inA(`members/${OWNER_A}`)), { role: "viewer", ...restamp(STAFF_A) }));
  });
  it("a new user on the guest list can create a business and become its first owner", async () => {
    const db = withEmail(STRANGER, LISTED);
    const batch = writeBatch(db);
    batch.set(doc(db, "businesses/fresh"),
      { name: "Fresh", currency: "USD", timezone: "UTC", ownerUid: STRANGER, ...stamp(STRANGER) });
    batch.set(doc(db, `businesses/fresh/members/${STRANGER}`), { role: "owner", ...stamp(STRANGER) });
    await assertSucceeds(batch.commit());
    await assertSucceeds(getDoc(doc(db, "businesses/fresh/products/none")));
  });
  it("a batch cannot be used to seize an existing business", async () => {
    const db = as(STRANGER);
    const batch = writeBatch(db);
    batch.update(doc(db, inA("")), { ownerUid: STRANGER, ...restamp(STRANGER) });
    batch.set(doc(db, inA(`members/${STRANGER}`)), { role: "owner", ...stamp(STRANGER) });
    await assertFails(batch.commit());
  });
  it("nobody can create a business owned by someone else", async () => {
    await assertFails(setDoc(doc(as(STRANGER), "businesses/fake"),
      { name: "Fake", currency: "USD", timezone: "UTC", ownerUid: OWNER_A, ...stamp(STRANGER) }));
  });
});

describe("5b. guest list", () => {
  const fresh = (uid: string) => ({ name: "Fresh", currency: "USD", timezone: "UTC", ownerUid: uid, ...stamp(uid) });
  const startBusiness = (db: ReturnType<typeof as>, uid: string) => {
    const batch = writeBatch(db);
    batch.set(doc(db, "businesses/fresh"), fresh(uid));
    batch.set(doc(db, `businesses/fresh/members/${uid}`), { role: "owner", ...stamp(uid) });
    return batch.commit();
  };

  it("an address not on the list cannot create a business", async () => {
    await assertFails(startBusiness(withEmail(STRANGER, "someone.else@example.com"), STRANGER));
  });
  it("an account with no email address cannot create a business", async () => {
    await assertFails(startBusiness(as(STRANGER), STRANGER));
  });
  it("a listed address that is not confirmed cannot create a business", async () => {
    await assertFails(startBusiness(withEmail(STRANGER, LISTED, false), STRANGER));
  });
  it("the check ignores capital letters in the address", async () => {
    await assertSucceeds(startBusiness(withEmail(STRANGER, "Listed@Example.com"), STRANGER));
  });
  it("a person can look up their own address, and only their own", async () => {
    await assertSucceeds(getDoc(doc(withEmail(STRANGER, LISTED), `allowedEmails/${LISTED}`)));
    await assertSucceeds(getDoc(doc(withEmail(STRANGER, "someone.else@example.com"), "allowedEmails/someone.else@example.com")));
    await assertFails(getDoc(doc(withEmail(STRANGER, "someone.else@example.com"), `allowedEmails/${LISTED}`)));
    await assertFails(getDoc(doc(anon(), `allowedEmails/${LISTED}`)));
  });
  it("nobody can read the whole list or add themselves to it", async () => {
    await assertFails(getDocs(collection(withEmail(OWNER_A, LISTED), "allowedEmails")));
    await assertFails(setDoc(doc(withEmail(STRANGER, "someone.else@example.com"), "allowedEmails/someone.else@example.com"), { note: "me" }));
    await assertFails(deleteDoc(doc(withEmail(OWNER_A, LISTED), `allowedEmails/${LISTED}`)));
  });
});

describe("5c. changing orders by hand", () => {
  const sq = () => inA("orders/square_sq1");
  it("staff can set a Square order's status and client by hand", async () => {
    await assertSucceeds(updateDoc(doc(as(STAFF_A), sq()), { status: "completed", statusSetByHand: true, ...restamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(as(STAFF_A), sq()), { customerId: "c1", customerName: "Sam Sample", clientSetByHand: true, ...restamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(as(STAFF_A), sq()), { statusSetByHand: false, clientSetByHand: false, refetch: true, ...restamp(STAFF_A) }));
  });
  it("viewers cannot, and the markers must be true or false", async () => {
    await assertFails(updateDoc(doc(as(VIEWER_A), sq()), { status: "completed", statusSetByHand: true, ...restamp(VIEWER_A) }));
    await assertFails(updateDoc(doc(as(STAFF_A), sq()), { statusSetByHand: "yes", ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(STAFF_A), sq()), { refetch: 1, ...restamp(STAFF_A) }));
  });
  it("hand changes cannot touch what marks an order as synced", async () => {
    await assertFails(updateDoc(doc(as(STAFF_A), sq()), { source: "manual", statusSetByHand: true, ...restamp(STAFF_A) }));
  });
});

describe("5d. order tags", () => {
  const sq = () => inA("orders/square_sq1");
  it("staff can tag orders, synced ones too, and take the tags off again", async () => {
    await assertSucceeds(updateDoc(doc(as(STAFF_A), inA("orders/o1")), { tags: ["gift", "rush"], ...restamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(as(STAFF_A), sq()), { tags: ["wholesale"], ...restamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(as(STAFF_A), inA("orders/o1")), { tags: deleteField(), ...restamp(STAFF_A) }));
  });
  it("tags are a list of at most 20, and viewers cannot change them", async () => {
    await assertFails(updateDoc(doc(as(STAFF_A), inA("orders/o1")), { tags: "gift", ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(STAFF_A), inA("orders/o1")), { tags: Array.from({ length: 21 }, (_, i) => `t${i}`), ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(VIEWER_A), inA("orders/o1")), { tags: ["gift"], ...restamp(VIEWER_A) }));
  });
  it("staff can hide an order and bring it back; hidden is true or false", async () => {
    await assertSucceeds(updateDoc(doc(as(STAFF_A), inA("orders/o1")), { hidden: true, ...restamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(as(STAFF_A), inA("orders/o1")), { hidden: deleteField(), ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(STAFF_A), inA("orders/o1")), { hidden: "yes", ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(VIEWER_A), inA("orders/o1")), { hidden: true, ...restamp(VIEWER_A) }));
  });
  it("staff add to the shop's tag list; everyone can read it; only owners delete", async () => {
    await assertSucceeds(setDoc(doc(as(STAFF_A), inA("orderTags/gift")), { name: "Gift", ...stamp(STAFF_A) }));
    await assertSucceeds(getDoc(doc(as(VIEWER_A), inA("orderTags/gift"))));
    await assertFails(setDoc(doc(as(VIEWER_A), inA("orderTags/rush")), { name: "Rush", ...stamp(VIEWER_A) }));
    await assertFails(setDoc(doc(as(STAFF_A), inA("orderTags/blank")), { name: "", ...stamp(STAFF_A) }));
    await assertFails(setDoc(doc(as(STAFF_A), inA("orderTags/long")), { name: "x".repeat(41), ...stamp(STAFF_A) }));
    await assertFails(getDoc(doc(as(OWNER_B), inA("orderTags/gift"))));
    await assertFails(deleteDoc(doc(as(STAFF_A), inA("orderTags/gift"))));
    await assertSucceeds(deleteDoc(doc(as(OWNER_A), inA("orderTags/gift"))));
  });
});

describe("5f. structured expenses", () => {
  const tx = (uid: string, extra: object = {}) => ({ type: "expense", amount: 15000, currency: "USD", date: "2026-11-06", description: "Pin order", ...stamp(uid), ...extra });
  it("staff can record a pin order and a supply with their details", async () => {
    const db = as(STAFF_A);
    await assertSucceeds(setDoc(doc(db, inA("transactions/po")), tx(STAFF_A, {
      vendor: "Olivia QY", categoryId: "pin-production",
      pinOrder: { manufacturer: "Olivia QY", lines: [{ name: "Husky", quantity: 50, unitCost: 62, mold: 6000 }], shipping: 2546 },
    })));
    await assertSucceeds(setDoc(doc(db, inA("transactions/sp")), tx(STAFF_A, { vendor: "Amazon", categoryId: "packaging", supply: { units: 70, unitName: "pin back" } })));
  });
  it("rejects malformed details", async () => {
    const db = as(STAFF_A);
    await assertFails(setDoc(doc(db, inA("transactions/x1")), tx(STAFF_A, { pinOrder: { manufacturer: "Olivia QY", lines: [] } })));
    await assertFails(setDoc(doc(db, inA("transactions/x2")), tx(STAFF_A, { pinOrder: "Olivia" })));
    await assertFails(setDoc(doc(db, inA("transactions/x3")), tx(STAFF_A, { supply: { units: 0 } })));
    await assertFails(setDoc(doc(db, inA("transactions/x4")), tx(STAFF_A, { vendor: 12 })));
  });
  it("owners set packing and postage per pin; staff cannot, and it must be a whole amount", async () => {
    await assertSucceeds(updateDoc(doc(as(OWNER_A), inA("")), { "costs.packingPerPin": 108, ...restamp(OWNER_A) }));
    await assertFails(updateDoc(doc(as(OWNER_A), inA("")), { "costs.packingPerPin": 1.08, ...restamp(OWNER_A) }));
    await assertFails(updateDoc(doc(as(OWNER_A), inA("")), { "costs.packingPerPin": -5, ...restamp(OWNER_A) }));
    await assertFails(updateDoc(doc(as(STAFF_A), inA("")), { "costs.packingPerPin": 108, ...restamp(STAFF_A) }));
  });
  it("staff set what a product costs to make and to send, as whole amounts, and can clear it", async () => {
    for (const key of ["madeCost", "packingCost"]) {
      await assertSucceeds(updateDoc(doc(as(STAFF_A), inA("products/p1")), { [key]: 113, ...restamp(STAFF_A) }));
      await assertFails(updateDoc(doc(as(STAFF_A), inA("products/p1")), { [key]: 1.13, ...restamp(STAFF_A) }));
      await assertFails(updateDoc(doc(as(STAFF_A), inA("products/p1")), { [key]: -1, ...restamp(STAFF_A) }));
      await assertFails(updateDoc(doc(as(VIEWER_A), inA("products/p1")), { [key]: 113, ...restamp(VIEWER_A) }));
      await assertSucceeds(updateDoc(doc(as(STAFF_A), inA("products/p1")), { [key]: deleteField(), ...restamp(STAFF_A) }));
    }
  });
  it("a product can name its manufacturer", async () => {
    await assertSucceeds(updateDoc(doc(as(STAFF_A), inA("products/p1")), { manufacturer: "Olivia QY", ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(STAFF_A), inA("products/p1")), { manufacturer: 3, ...restamp(STAFF_A) }));
  });
});

describe("5e. events", () => {
  const ev = (uid: string, extra: object = {}) => ({ name: "Summer fair", startsAt: Timestamp.now(), ...stamp(uid), ...extra });
  it("staff can create and edit events, with a location and an end", async () => {
    const db = as(STAFF_A);
    const later = Timestamp.fromMillis(Date.now() + 86_400_000);
    await assertSucceeds(setDoc(doc(db, inA("events/x")), ev(STAFF_A, { location: "Park", endsAt: later, notes: "Booth 4" })));
    await assertSucceeds(updateDoc(doc(db, inA("events/ev1")), { location: "Main street", ...restamp(STAFF_A) }));
  });
  it("an event needs a name, and cannot end before it starts", async () => {
    const db = as(STAFF_A);
    await assertFails(setDoc(doc(db, inA("events/x")), ev(STAFF_A, { name: "" })));
    await assertFails(setDoc(doc(db, inA("events/x")), ev(STAFF_A, { endsAt: Timestamp.fromMillis(Date.now() - 86_400_000) })));
    await assertFails(setDoc(doc(db, inA("events/x")), ev(STAFF_A, { location: 12 })));
  });
  it("an event can have no dates yet (TBD), but not an end without a start", async () => {
    const db = as(STAFF_A);
    await assertSucceeds(setDoc(doc(db, inA("events/tbd")), { name: "Pop-up, date to come", ...stamp(STAFF_A) }));
    await assertFails(setDoc(doc(db, inA("events/x")), { name: "End only", endsAt: Timestamp.now(), ...stamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(db, inA("events/tbd")), { startsAt: Timestamp.now(), ...restamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(db, inA("events/ev1")), { startsAt: deleteField(), endsAt: deleteField(), ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(db, inA("events/tbd")), { startsAt: "soon", ...restamp(STAFF_A) }));
  });
  it("viewers can read events but not change them; only owners delete", async () => {
    await assertSucceeds(getDoc(doc(as(VIEWER_A), inA("events/ev1"))));
    await assertFails(setDoc(doc(as(VIEWER_A), inA("events/x")), ev(VIEWER_A)));
    await assertFails(updateDoc(doc(as(VIEWER_A), inA("events/ev1")), { name: "Hacked", ...restamp(VIEWER_A) }));
    await assertFails(deleteDoc(doc(as(STAFF_A), inA("events/ev1"))));
    await assertSucceeds(deleteDoc(doc(as(OWNER_A), inA("events/ev1"))));
  });
  it("staff can link and unlink any order, synced ones too; the link must be text", async () => {
    await assertSucceeds(updateDoc(doc(as(STAFF_A), inA("orders/o1")), { eventId: "ev1", ...restamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(as(STAFF_A), inA("orders/square_sq1")), { eventId: "ev1", ...restamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(as(STAFF_A), inA("orders/o1")), { eventId: deleteField(), ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(STAFF_A), inA("orders/o1")), { eventId: 5, ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(VIEWER_A), inA("orders/o1")), { eventId: "ev1", ...restamp(VIEWER_A) }));
  });
  it("nothing in another business's events is readable", async () => {
    await assertFails(getDoc(doc(as(OWNER_A), inB("events/ev1"))));
  });
});

describe("5i. packing groups", () => {
  const group = (uid: string, extra: object = {}) => ({ name: "Large pins", amount: 650, tagIds: ["t1"], ...stamp(uid), ...extra });
  const path = inA("packingGroups/g1");
  it("owners make, change and delete them; staff read; viewers and strangers get nothing", async () => {
    await assertFails(setDoc(doc(as(STAFF_A), path), group(STAFF_A)));
    await assertSucceeds(setDoc(doc(as(OWNER_A), path), group(OWNER_A)));
    await assertSucceeds(updateDoc(doc(as(OWNER_A), path), { amount: 0, ...restamp(OWNER_A) }));
    await assertSucceeds(updateDoc(doc(as(OWNER_A), path), { amount: deleteField(), ...restamp(OWNER_A) }));
    await assertFails(updateDoc(doc(as(STAFF_A), path), { amount: 1, ...restamp(STAFF_A) }));
    await assertSucceeds(getDoc(doc(as(STAFF_A), path)));
    await assertFails(getDoc(doc(as(VIEWER_A), path)));
    await assertFails(getDoc(doc(as(STRANGER), path)));
    await assertFails(deleteDoc(doc(as(STAFF_A), path)));
    await assertSucceeds(deleteDoc(doc(as(OWNER_A), path)));
  });
  it("refuses groups that make no sense", async () => {
    for (const bad of [{ name: "" }, { amount: -1 }, { amount: 1.5 }, { amount: "1" }, { tagIds: "t1" }]) {
      await assertFails(setDoc(doc(as(OWNER_A), path), group(OWNER_A, bad)));
    }
    await assertFails(setDoc(doc(as(OWNER_A), inB("packingGroups/g1")), group(OWNER_A)));
  });
});

describe("5h. goals", () => {
  const goal = (uid: string, extra: object = {}) => ({ metric: "itemsSold", every: "month", target: 200, ...stamp(uid), ...extra });
  const path = inA("goals/month_itemsSold");
  it("owners set, change and remove them; staff read; viewers and strangers get nothing", async () => {
    await assertFails(setDoc(doc(as(STAFF_A), path), goal(STAFF_A)));
    await assertSucceeds(setDoc(doc(as(OWNER_A), path), goal(OWNER_A)));
    await assertSucceeds(updateDoc(doc(as(OWNER_A), path), { target: 250, ...restamp(OWNER_A) }));
    await assertFails(updateDoc(doc(as(STAFF_A), path), { target: 1, ...restamp(STAFF_A) }));
    await assertSucceeds(getDoc(doc(as(STAFF_A), path)));
    await assertFails(getDoc(doc(as(VIEWER_A), path)));
    await assertFails(getDoc(doc(as(STRANGER), path)));
    await assertFails(deleteDoc(doc(as(STAFF_A), path)));
    await assertSucceeds(deleteDoc(doc(as(OWNER_A), path)));
  });
  it("refuses goals that make no sense", async () => {
    const db = as(OWNER_A);
    for (const bad of [{ target: 0 }, { target: 1.5 }, { metric: "likes" }, { every: "week" }, { metric: "profit" }]) {
      await assertFails(setDoc(doc(db, path), goal(OWNER_A, bad)));
    }
    await assertFails(setDoc(doc(db, inA("goals/month_margin")), goal(OWNER_A, { metric: "margin", target: 100 })));
    await assertSucceeds(setDoc(doc(db, inA("goals/month_margin")), goal(OWNER_A, { metric: "margin", target: 55 })));
    await assertFails(setDoc(doc(db, inB("goals/month_itemsSold")), goal(OWNER_A)));
  });
});

describe("5f. inventory groups", () => {
  const grp = (uid: string, extra: object = {}) => ({ name: "Stickers", icon: "sticker", ...stamp(uid), ...extra });
  it("there are 25 icons, and the rules accept every one of them and nothing else", async () => {
    expect(new Set(GROUP_ICONS).size).toBe(25);
    const db = as(STAFF_A);
    for (const icon of GROUP_ICONS) await assertSucceeds(setDoc(doc(db, inA(`groups/${icon}`)), grp(STAFF_A, { icon })));
    await assertFails(setDoc(doc(db, inA("groups/bad")), grp(STAFF_A, { icon: "rocket" })));
    await assertFails(setDoc(doc(db, inA("groups/none")), { name: "No icon", ...stamp(STAFF_A) }));
  });
  it("a group needs a name of a sensible length", async () => {
    const db = as(STAFF_A);
    await assertFails(setDoc(doc(db, inA("groups/x")), grp(STAFF_A, { name: "" })));
    await assertFails(setDoc(doc(db, inA("groups/x")), grp(STAFF_A, { name: "x".repeat(101) })));
  });
  it("staff can rename, change the icon and delete; viewers can only read", async () => {
    await assertSucceeds(updateDoc(doc(as(STAFF_A), inA("groups/g1")), { name: "Enamel pins", icon: "gem", ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(STAFF_A), inA("groups/g1")), { icon: "rocket", ...restamp(STAFF_A) }));
    await assertSucceeds(getDoc(doc(as(VIEWER_A), inA("groups/g1"))));
    await assertFails(setDoc(doc(as(VIEWER_A), inA("groups/x")), grp(VIEWER_A)));
    await assertFails(updateDoc(doc(as(VIEWER_A), inA("groups/g1")), { name: "Hacked", ...restamp(VIEWER_A) }));
    await assertFails(deleteDoc(doc(as(VIEWER_A), inA("groups/g1"))));
    await assertSucceeds(deleteDoc(doc(as(STAFF_A), inA("groups/g1"))));
  });
  it("staff can file a product under a group and take it out again", async () => {
    await assertSucceeds(updateDoc(doc(as(STAFF_A), inA("products/p1")), { groupId: "g1", ...restamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(as(STAFF_A), inA("products/p1")), { groupId: deleteField(), ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(STAFF_A), inA("products/p1")), { groupId: 7, ...restamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(as(STAFF_A), inA("products/p1")), { tagIds: ["g1", "g2"], groupId: deleteField(), ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(STAFF_A), inA("products/p1")), { tagIds: "g1", ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(STAFF_A), inA("products/p1")), { tagIds: Array.from({ length: 31 }, (_, i) => `t${i}`), ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(VIEWER_A), inA("products/p1")), { groupId: "g1", ...restamp(VIEWER_A) }));
  });
  it("another business's groups are out of reach", async () => {
    await assertFails(getDoc(doc(as(OWNER_A), inB("groups/g1"))));
    await assertFails(setDoc(doc(as(OWNER_A), inB("groups/x")), grp(OWNER_A)));
  });
});

describe("5d. merging duplicate orders", () => {
  it("staff can merge, undo and dismiss; viewers cannot", async () => {
    await assertSucceeds(updateDoc(doc(as(STAFF_A), inA("orders/o1")), { mergedInto: "square_sq1", mergeKind: "hand", ...restamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(as(STAFF_A), inA("orders/square_sq1")), { mergedFrom: ["o1"], ...restamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(as(STAFF_A), inA("orders/o1")), { mergedInto: deleteField(), mergeKind: deleteField(), notDuplicateOf: ["square_sq1"], ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(VIEWER_A), inA("orders/o1")), { mergedInto: "square_sq1", ...restamp(VIEWER_A) }));
  });
  it("merge fields must be the right kind", async () => {
    await assertFails(updateDoc(doc(as(STAFF_A), inA("orders/o1")), { mergedInto: 5, ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(STAFF_A), inA("orders/o1")), { mergeKind: "magic", ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(STAFF_A), inA("orders/o1")), { mergedFrom: "o2", ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(as(STAFF_A), inA("orders/o1")), { inPerson: "yes", ...restamp(STAFF_A) }));
  });
});

describe("6. server-only collections", () => {
  for (const who of [OWNER_A, STAFF_A, VIEWER_A]) {
    it(`${who} cannot write them`, async () => {
      const db = as(who);
      for (const p of SERVER_ONLY) {
        await assertFails(setDoc(doc(db, inA(p)), { status: "connected" }));
        await assertFails(updateDoc(doc(db, inA(p)), { status: "error" }));
        await assertFails(deleteDoc(doc(db, inA(p))));
      }
      await assertFails(addDoc(collection(db, inA("auditLog")), { actor: who, action: "delete", path: "x" }));
      await assertFails(setDoc(doc(db, inA("assistantThreads/x")), { ownerUid: who, title: "t" }));
      await assertFails(setDoc(doc(db, inA(`assistantThreads/th_${OWNER_A}/messages/x`)),
        { ownerUid: who, role: "assistant", text: "forged" }));
      await assertFails(setDoc(doc(db, `users/${who}/memberships/${B}`), { role: "owner" }));
    });
  }
  it("members can read connection status; staff can read financial totals", async () => {
    await assertSucceeds(getDoc(doc(as(VIEWER_A), inA("connections/square"))));
    await assertSucceeds(getDoc(doc(as(STAFF_A), inA("stats/daily_2026-12-01"))));
  });
  it("entries the server derives from orders cannot be forged, edited or deleted", async () => {
    const tx = { type: "income", amount: 500, currency: "USD", date: "2026-12-02" };
    await assertFails(setDoc(doc(as(STAFF_A), inA("transactions/x1")), { ...tx, auto: true, ...stamp(STAFF_A) }));
    await assertFails(setDoc(doc(as(OWNER_A), inA("transactions/x2")), { ...tx, channel: "etsy", ...stamp(OWNER_A) }));
    await assertFails(updateDoc(doc(as(OWNER_A), inA("transactions/income-o1")), { amount: 1, ...restamp(OWNER_A) }));
    await assertFails(deleteDoc(doc(as(OWNER_A), inA("transactions/income-o1"))));
    await assertFails(updateDoc(doc(as(OWNER_A), inA("transactions/t1")), { auto: true, ...restamp(OWNER_A) }));
    await assertFails(setDoc(doc(as(STAFF_A), inA("transactions/x3")), { ...tx, amount: -500, ...stamp(STAFF_A) }));
    // Ordinary entries still work.
    await assertSucceeds(updateDoc(doc(as(OWNER_A), inA("transactions/t1")), { amount: 1300, ...restamp(OWNER_A) }));
    await assertSucceeds(deleteDoc(doc(as(OWNER_A), inA("transactions/t1"))));
  });
});

describe("7. personal data", () => {
  const layout = (uidStamp = true) => ({
    layouts: { lg: [{ widgetId: "orders", x: 0, y: 0, w: 6, h: 2 }], sm: [] },
    settings: { orders: { limit: 5 } },
    ...(uidStamp ? { updatedAt: serverTimestamp() } : {}),
  });
  it("a user can read and write only their own dashboard", async () => {
    await assertSucceeds(getDoc(doc(as(STAFF_A), inA(`dashboards/${STAFF_A}`))));
    await assertSucceeds(setDoc(doc(as(STAFF_A), inA(`dashboards/${STAFF_A}`)), layout()));
    await assertSucceeds(setDoc(doc(as(VIEWER_A), inA(`dashboards/${VIEWER_A}`)), layout()));
    await assertFails(getDoc(doc(as(STAFF_A), inA(`dashboards/${OWNER_A}`))));
    await assertFails(setDoc(doc(as(STAFF_A), inA(`dashboards/${OWNER_A}`)), layout()));
    await assertFails(setDoc(doc(as(OWNER_A), inA(`dashboards/${STAFF_A}`)), layout()));
    await assertFails(setDoc(doc(as(STRANGER), inA(`dashboards/${STRANGER}`)), layout()));
  });
  it("dashboard shape is limited", async () => {
    const ref = doc(as(STAFF_A), inA(`dashboards/${STAFF_A}`));
    const many = Array.from({ length: 41 }, (_, i) => ({ widgetId: `w${i}`, x: 0, y: i, w: 1, h: 1 }));
    await assertFails(setDoc(ref, { layouts: { lg: many }, updatedAt: serverTimestamp() }));
    await assertFails(setDoc(ref, { layouts: { xl: [] }, updatedAt: serverTimestamp() }));
    await assertFails(setDoc(ref, { ...layout(), role: "owner" }));
    await assertFails(setDoc(ref, { layouts: { lg: "nope" }, updatedAt: serverTimestamp() }));
  });
  it("a user can read only their own assistant threads and messages", async () => {
    await assertSucceeds(getDoc(doc(as(OWNER_A), inA(`assistantThreads/th_${OWNER_A}`))));
    await assertSucceeds(getDoc(doc(as(OWNER_A), inA(`assistantThreads/th_${OWNER_A}/messages/msg1`))));
    await assertFails(getDoc(doc(as(STAFF_A), inA(`assistantThreads/th_${OWNER_A}`))));
    await assertFails(getDoc(doc(as(STAFF_A), inA(`assistantThreads/th_${OWNER_A}/messages/msg1`))));
    await assertFails(getDoc(doc(as(OWNER_A), inA(`assistantThreads/th_${STAFF_A}`))));
    await assertFails(getDocs(collection(as(STAFF_A), inA("assistantThreads"))));
    const mine = await assertSucceeds(
      getDocs(query(collection(as(STAFF_A), inA("assistantThreads")), where("ownerUid", "==", STAFF_A))));
    expect(mine.size).toBe(1);
  });
  it("a user can read and write only their own profile", async () => {
    await assertSucceeds(getDoc(doc(as(OWNER_A), `users/${OWNER_A}`)));
    await assertSucceeds(setDoc(doc(as(OWNER_A), `users/${OWNER_A}`), { preferences: { theme: "dark" } }));
    await assertSucceeds(getDoc(doc(as(OWNER_A), `users/${OWNER_A}/memberships/${A}`)));
    await assertFails(setDoc(doc(as(OWNER_A), `users/${OWNER_A}`), { preferences: { theme: "neon" } }));
    await assertSucceeds(setDoc(doc(as(OWNER_A), `users/${OWNER_A}`), { preferences: { theme: "dark", font: "classic" } }));
    await assertSucceeds(setDoc(doc(as(OWNER_A), `users/${OWNER_A}`), { preferences: { font: "storybook" } }));
    await assertFails(setDoc(doc(as(OWNER_A), `users/${OWNER_A}`), { preferences: { font: "comic-sans" } }));
    await assertSucceeds(setDoc(doc(as(OWNER_A), `users/${OWNER_A}`), { preferences: { palette: "forest" } }));
    await assertFails(setDoc(doc(as(OWNER_A), `users/${OWNER_A}`), { preferences: { palette: "neon" } }));
    await assertSucceeds(setDoc(doc(as(OWNER_A), `users/${OWNER_A}`), { preferences: { navOrder: ["/money", "/", "/orders"] } }));
    await assertFails(setDoc(doc(as(OWNER_A), `users/${OWNER_A}`), { preferences: { navOrder: "/money" } }));
    await assertFails(setDoc(doc(as(OWNER_A), `users/${OWNER_A}`), { preferences: { navOrder: Array.from({ length: 31 }, (_, i) => `/p${i}`) } }));
    await assertFails(getDoc(doc(as(STAFF_A), `users/${OWNER_A}`)));
    await assertFails(getDoc(doc(as(STAFF_A), `users/${OWNER_A}/memberships/${A}`)));
    await assertFails(setDoc(doc(as(STAFF_A), `users/${OWNER_A}`), { preferences: { theme: "dark" } }));
  });
});

describe("8. validation", () => {
  const orderRef = (id: string) => doc(as(STAFF_A), inA(`orders/${id}`));
  it("rejects float money", async () => {
    await assertFails(setDoc(orderRef("f1"), newOrder(STAFF_A, { total: 12.5 })));
    await assertFails(setDoc(orderRef("f2"), newOrder(STAFF_A, { fees: 0.35 })));
    await assertFails(setDoc(doc(as(STAFF_A), inA("variants/x")),
      { productId: "p1", sku: "S", price: 9.99, currency: "USD", ...stamp(STAFF_A) }));
    await assertFails(setDoc(doc(as(STAFF_A), inA("transactions/x")),
      { type: "expense", amount: 4.2, currency: "USD", date: "2026-12-02", ...stamp(STAFF_A) }));
    await assertSucceeds(setDoc(orderRef("ok"), newOrder(STAFF_A, { fees: 35 })));
  });
  it("rejects unknown enum values and malformed fields", async () => {
    await assertFails(setDoc(orderRef("e1"), newOrder(STAFF_A, { status: "teleported" })));
    await assertFails(setDoc(orderRef("e2"), newOrder(STAFF_A, { channel: "carrier-pigeon" })));
    await assertFails(setDoc(orderRef("e3"), newOrder(STAFF_A, { currency: "dollars" })));
    await assertFails(setDoc(orderRef("e4"), newOrder(STAFF_A, { placedAt: "yesterday" })));
    await assertFails(setDoc(doc(as(STAFF_A), inA("products/x")), { name: "x", status: "secret", ...stamp(STAFF_A) }));
    await assertFails(setDoc(doc(as(STAFF_A), inA("products/x")), { status: "draft", ...stamp(STAFF_A) }));
    await assertFails(setDoc(doc(as(STAFF_A), inA("transactions/x")),
      { type: "expense", amount: 1, currency: "USD", date: "12/02/2026", ...stamp(STAFF_A) }));
    await assertFails(setDoc(doc(as(STAFF_A), inA("stockMovements/x")),
      { variantId: "v1", locationId: "l1", delta: 0, reason: "sale", ...stamp(STAFF_A) }));
    await assertFails(setDoc(doc(as(STAFF_A), inA("stockLevels/wrong-id")),
      { variantId: "v1", locationId: "l1", quantity: 1, ...stamp(STAFF_A) }));
    await assertFails(setDoc(doc(as(STAFF_A), inA("brand/other")), { colors: {}, ...stamp(STAFF_A) }));
  });
  it("rejects spoofed or missing audit fields", async () => {
    await assertFails(setDoc(orderRef("s1"), newOrder(STAFF_A, { createdBy: OWNER_A })));
    await assertFails(setDoc(orderRef("s2"), newOrder(STAFF_A, { updatedBy: OWNER_A })));
    await assertFails(setDoc(orderRef("s3"), newOrder(STAFF_A, { createdAt: Timestamp.fromDate(new Date("2020-01-01")) })));
    await assertFails(setDoc(orderRef("s4"), { channel: "market", status: "open", currency: "USD", total: 1, placedAt: Timestamp.now() }));
    await assertFails(updateDoc(orderRef("o1"), { createdBy: STAFF_A, ...restamp(STAFF_A) }));
    await assertFails(updateDoc(orderRef("o1"), { createdAt: serverTimestamp(), ...restamp(STAFF_A) }));
    await assertFails(updateDoc(orderRef("o1"), { status: "shipped" }));
    await assertFails(updateDoc(orderRef("o1"), { status: "shipped", updatedBy: OWNER_A, updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(orderRef("o1"), { status: "shipped", ...restamp(STAFF_A) }));
  });
  it("rejects client-set sync fields", async () => {
    await assertFails(setDoc(orderRef("y1"), newOrder(STAFF_A, { source: "square" })));
    await assertFails(setDoc(orderRef("y2"), newOrder(STAFF_A, { externalId: "abc" })));
    await assertFails(setDoc(orderRef("y3"), newOrder(STAFF_A, { syncedAt: serverTimestamp() })));
    await assertFails(updateDoc(orderRef("o1"), { source: "etsy", ...restamp(STAFF_A) }));
    await assertFails(updateDoc(orderRef("square_sq1"), { externalId: "other", ...restamp(STAFF_A) }));
    await assertFails(updateDoc(orderRef("square_sq1"), { source: "manual", ...restamp(STAFF_A) }));
    await assertSucceeds(setDoc(orderRef("y4"), newOrder(STAFF_A, { source: "manual" })));
    // Non-sync fields on a synced record stay editable.
    await assertSucceeds(updateDoc(orderRef("square_sq1"), { status: "shipped", ...restamp(STAFF_A) }));
  });
  it("rejects client-set server totals", async () => {
    const db = as(STAFF_A);
    await assertFails(setDoc(doc(db, inA("customers/x")), { name: "P", lifetimeSpend: 999999, ...stamp(STAFF_A) }));
    await assertFails(updateDoc(doc(db, inA("customers/c1")), { orderCount: 50, ...restamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(db, inA("customers/c1")), { notes: "prefers email", ...restamp(STAFF_A) }));
    await assertFails(updateDoc(doc(db, inA("socialPosts/sp1")), { metrics: { likes: 1000000 }, ...restamp(STAFF_A) }));
    await assertSucceeds(updateDoc(doc(db, inA("socialPosts/sp1")), { caption: "edited", ...restamp(STAFF_A) }));
  });
});

describe("default deny", () => {
  it("unknown paths are closed to everyone", async () => {
    await assertFails(getDoc(doc(as(OWNER_A), "secrets/x")));
    await assertFails(setDoc(doc(as(OWNER_A), "secrets/x"), { a: 1 }));
    await assertFails(getDoc(doc(as(OWNER_A), inA("unknownCollection/x"))));
    await assertFails(setDoc(doc(as(OWNER_A), inA("tokens/square")), { accessToken: "x" }));
    await assertFails(getDocs(collection(as(OWNER_A), "businesses")));
    await assertFails(getDocs(collection(as(OWNER_A), "users")));
  });
  it("connector internals are closed even to owners", async () => {
    for (const path of ["oauthStates/s1", "syncRequests/r1", "squareMerchants/M1", inA("tokens/square"), "etsyShops/777", inA("tokens/etsy"), inA("connectorSettings/etsy")]) {
      await assertFails(getDoc(doc(as(OWNER_A), path)));
      await assertFails(setDoc(doc(as(OWNER_A), path), { businessId: A }));
    }
    await assertFails(setDoc(doc(as(OWNER_A), inA("connections/square")), { status: "connected" }));
    await assertFails(setDoc(doc(as(OWNER_A), inA("syncRuns/r1")), { provider: "square", status: "succeeded" }));
  });
});
