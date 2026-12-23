/**
 * Loads sample data into the LOCAL emulators. Safe to run repeatedly: every
 * document has a fixed id and fixed timestamps, so a second run writes the
 * same data again.
 *
 * It refuses to run against anything but a demo project on the emulators.
 */
import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import type { ZodTypeAny } from "zod";
import * as S from "@sbm/schema";

const PROJECT_ID = "demo-sbm";
process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= "127.0.0.1:9099";
for (const v of ["FIRESTORE_EMULATOR_HOST", "FIREBASE_AUTH_EMULATOR_HOST"]) {
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(process.env[v]!)) {
    throw new Error(`${v} must point at a local emulator; refusing to seed ${process.env[v]}`);
  }
}
if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  throw new Error("GOOGLE_APPLICATION_CREDENTIALS is set; refusing to seed with real credentials present");
}

if (!getApps().length) initializeApp({ projectId: PROJECT_ID });
const db = getFirestore();
const auth = getAuth();

const ts = (iso: string) => Timestamp.fromDate(new Date(iso));
const EPOCH = ts("2026-11-30T17:00:00Z");
const SEEDER = "system:seed";
const audit = { createdAt: EPOCH, updatedAt: EPOCH, createdBy: SEEDER, updatedBy: SEEDER };

let written = 0;
/** Validate against the shared schema, then write. A schema mismatch fails the seed. */
async function put(path: string, schema: ZodTypeAny, data: unknown): Promise<void> {
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new Error(`${path} does not match its schema: ${parsed.error.message}`);
  await db.doc(path).set(parsed.data);
  written++;
}

/** Small deterministic generator so "random" sample data is identical on every run. */
function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

// ------------------------------------------------------------------ people

const PASSWORD = "local-emulator-only";
const PEOPLE = [
  { uid: "user-olive-owner", email: "olive.owner@example.com", name: "Olive Owner" },
  { uid: "user-sid-staff", email: "sid.staff@example.com", name: "Sid Staff" },
  { uid: "user-vera-viewer", email: "vera.viewer@example.com", name: "Vera Viewer" },
  { uid: "user-tao-owner", email: "tao.owner@example.com", name: "Tao Owner" },
] as const;
const [OLIVE, SID, VERA, TAO] = PEOPLE;

async function seedPeople() {
  for (const p of PEOPLE) {
    const props = { email: p.email, displayName: p.name, password: PASSWORD, emailVerified: true };
    try {
      await auth.updateUser(p.uid, props);
    } catch {
      await auth.createUser({ uid: p.uid, ...props });
    }
    await put(`users/${p.uid}`, S.user, { displayName: p.name, preferences: { theme: "system" } });
  }
}

// Who may set up a business. Sample owners are listed; "new.owner" is listed
// but has no business yet, and "outsider" can sign in but is not listed.
async function seedGuestList() {
  const extra = [
    { uid: "user-new-owner", email: "new.owner@example.com", name: "Nia New" },
    { uid: "user-outsider", email: "outsider@example.com", name: "Otto Outsider" },
  ];
  for (const p of extra) {
    const props = { email: p.email, displayName: p.name, password: PASSWORD, emailVerified: true };
    try { await auth.updateUser(p.uid, props); } catch { await auth.createUser({ uid: p.uid, ...props }); }
  }
  for (const email of [OLIVE.email, TAO.email, "new.owner@example.com"]) {
    await db.doc(`allowedEmails/${email}`).set({ note: "sample guest" });
  }
}

async function seedMembers(b: string, businessName: string, members: [typeof PEOPLE[number], S.Role][]) {
  for (const [p, role] of members) {
    await put(`businesses/${b}/members/${p.uid}`, S.member, { role, displayName: p.name, email: p.email, ...audit });
    await put(`users/${p.uid}/memberships/${b}`, S.membership, { role, businessName, updatedAt: EPOCH });
  }
}

const DEFAULT_LAYOUT: S.WidgetPlacement[] = [
  { widgetId: "orders-to-ship", x: 0, y: 0, w: 4, h: 3 },
  { widgetId: "cash-snapshot", x: 4, y: 0, w: 4, h: 3 },
  { widgetId: "low-stock", x: 8, y: 0, w: 4, h: 3 },
  { widgetId: "sales-by-channel", x: 0, y: 3, w: 8, h: 3 },
  { widgetId: "assistant-note", x: 8, y: 3, w: 4, h: 3 },
  { widgetId: "upcoming-posts", x: 0, y: 6, w: 6, h: 3 },
  { widgetId: "partner-deadlines", x: 6, y: 6, w: 6, h: 3 },
];
const dashboardDoc = () => ({
  layouts: {
    lg: DEFAULT_LAYOUT,
    md: DEFAULT_LAYOUT.map((w, i) => ({ ...w, x: (i % 2) * 3, y: Math.floor(i / 2) * 3, w: 3, h: 3 })),
    sm: DEFAULT_LAYOUT.map((w, i) => ({ ...w, x: 0, y: i * 3, w: 1, h: 3 })),
  },
  updatedAt: EPOCH,
});

// --------------------------------------------------------- business 1: pins

const PIN = "biz-pin-shop";
const BREEDS = ["Corgi", "Australian Shepherd", "Golden Retriever", "Dachshund", "Shiba Inu", "Pug", "Border Collie",
  "Greyhound", "Beagle", "Poodle", "Husky", "Boxer", "Terrier", "Labrador"];

async function seedPinShop() {
  const root = `businesses/${PIN}`;
  await put(root, S.business, {
    name: "Sample Pin Shop", currency: "USD", timezone: "America/Los_Angeles", ownerUid: OLIVE.uid,
    assistant: { name: "Luna", tone: "warm and plain-spoken" }, ...audit,
  });
  await seedMembers(PIN, "Sample Pin Shop", [[OLIVE, "owner"], [SID, "staff"], [VERA, "viewer"]]);
  for (const p of [OLIVE, SID, VERA]) await put(`${root}/dashboards/${p.uid}`, S.dashboard, dashboardDoc());

  await put(`${root}/locations/studio`, S.location, { name: "Home studio", ...audit });
  await put(`${root}/locations/market`, S.location, { name: "Market stall", ...audit });

  // 14 pins and 2 pin boards = 16 products, one variant each.
  const catalog = [
    ...BREEDS.map((breed, i) => ({
      id: `pin-${String(i + 1).padStart(2, "0")}`, name: `${breed} pin`, category: "Pins",
      sku: `PIN-${String(i + 1).padStart(2, "0")}`, price: 1200, cost: 310,
    })),
    { id: "board-small", name: "Small pin board", category: "Boards", sku: "BRD-S", price: 7000, cost: 2400 },
    { id: "board-large", name: "Large pin board", category: "Boards", sku: "BRD-L", price: 11000, cost: 3900 },
  ];
  const stock = rng(7);
  // The pins on the sample pin order below, made by one manufacturer.
  const PIN_ORDER_IDS = ["pin-02", "pin-11", "pin-01", "pin-05"];
  // A product can wear several tags: these also wear "Best sellers".
  const BEST_SELLERS = ["pin-01", "pin-11", "board-small"];
  // Groups for the inventory page; products join the group named like their category.
  const GROUPS = [
    { id: "grp-pins", name: "Pins", icon: "pin", category: "Pins" },
    { id: "grp-boards", name: "Boards", icon: "layers", category: "Boards" },
    { id: "grp-stickers", name: "Stickers", icon: "sticker", category: "Stickers" },
    { id: "grp-best", name: "Best sellers", icon: "star", category: "" },
  ] as const;
  for (const g of GROUPS) await put(`${root}/groups/${g.id}`, S.productGroup, { name: g.name, icon: g.icon, ...audit });
  for (const p of catalog) {
    await put(`${root}/products/${p.id}`, S.product, {
      name: p.name, status: "active", category: p.category, ...(PIN_ORDER_IDS.includes(p.id) ? { manufacturer: "Olivia QY" } : {}), tagIds: [...(GROUPS.find((g) => g.category === p.category) ? [GROUPS.find((g) => g.category === p.category)!.id] : []), ...(BEST_SELLERS.includes(p.id) ? ["grp-best"] : [])], description: `Sample ${p.name.toLowerCase()}.`, ...audit,
    });
    await put(`${root}/variants/${p.id}-default`, S.variant, {
      productId: p.id, sku: p.sku, price: p.price, cost: p.cost, currency: "USD", ...audit,
    });
    const variantId = `${p.id}-default`;
    const quantity = Math.floor(stock() * 40); // some land under the reorder point on purpose
    await put(`${root}/stockLevels/${S.stockLevelId(variantId, "studio")}`, S.stockLevel, {
      variantId, locationId: "studio", productId: p.id, quantity, reorderPoint: 8, ...audit,
    });
    await put(`${root}/stockMovements/initial-${p.id}`, S.stockMovement, {
      variantId, locationId: "studio", delta: quantity || 1, reason: "restock", note: "Opening count", ...audit,
    });
  }

  const customers = ["Avery Alder", "Blake Birch", "Casey Cedar", "Drew Dogwood", "Emery Elm", "Finley Fir",
    "Gray Ginkgo", "Harper Hazel"].map((name, i) => ({ id: `cust-${i + 1}`, name }));
  const spend = new Map<string, { total: number; count: number }>();

  await put(`${root}/categories/sales`, S.category, { name: "Sales", kind: "income", ...audit });
  await put(`${root}/categories/platform-fees`, S.category, { name: "Platform fees", kind: "expense", ...audit });
  await put(`${root}/categories/materials`, S.category, { name: "Materials", kind: "expense", ...audit });
  await put(`${root}/categories/shipping`, S.category, { name: "Shipping", kind: "expense", ...audit });
  await put(`${root}/categories/donations`, S.category, { name: "Donations", kind: "expense", ...audit });

  // Two events; orders placed on their days are linked to them below.
  const EVENTS = [
    { id: "ev-craft-fair", name: "Holiday craft fair", location: "Riverside Community Hall", from: 5, to: 6, notes: "Booth 12. Setup from 7am." },
    { id: "ev-winter-market", name: "Winter night market", location: "Old Town Square", from: 12, to: 12, notes: "" },
    { id: "ev-spring-fair", name: "Spring maker fair", location: "Harbor Pavilion", from: 20, to: 21, notes: "Applied; waiting to hear back." },
  ];
  // One with no date yet: it waits in the events list as TBD until dragged onto the calendar.
  await put(`${root}/events/ev-pop-up-tbd`, S.event, { name: "Bookshop pop-up", location: "Corner Books", notes: "Waiting on the shop to confirm a weekend.", ...audit });
  for (const e of EVENTS) {
    await put(`${root}/events/${e.id}`, S.event, {
      name: e.name, location: e.location, ...(e.notes ? { notes: e.notes } : {}),
      startsAt: ts(`2026-12-${String(e.from).padStart(2, "0")}T09:00:00-08:00`),
      endsAt: ts(`2026-12-${String(e.to).padStart(2, "0")}T17:00:00-08:00`), ...audit,
    });
  }

  // 36 orders across three sources over 14 days.
  const r = rng(42);
  const SOURCES = [
    { source: "square", channel: "square", feeRate: 0.029, feeFixed: 30 },
    { source: "etsy", channel: "etsy", feeRate: 0.095, feeFixed: 20 },
    { source: "manual", channel: "market", feeRate: 0, feeFixed: 0 },
  ] as const;
  const STATUSES = ["paid", "paid", "shipped", "completed", "completed", "open"] as const;
  // Every ledger entry written below, so the totals can be computed exactly as the server computes them.
  const ledger: (S.LedgerEntry & { date: string })[] = [];

  // A few order tags, put on some of the orders below.
  const TAGS = ["Gift", "Rush", "Local pickup", "Repeat buyer"];
  for (const name of TAGS) await put(`${root}/orderTags/${name.toLowerCase().replace(/[^a-z0-9]/g, (c) => `_${c.codePointAt(0)!.toString(16)}`)}`, S.orderTag, { name, ...audit });
  const tagsFor = (i: number) => [i % 4 === 0 && "Gift", i % 7 === 0 && "Rush", i % 5 === 1 && "Local pickup", i % 6 === 2 && "Repeat buyer"].filter((t): t is string => Boolean(t));

  for (let i = 1; i <= 36; i++) {
    const src = SOURCES[i % 3];
    const dayNum = 1 + Math.floor(r() * 14);
    const date = `2026-12-${String(dayNum).padStart(2, "0")}`;
    const placedAt = ts(`${date}T${String(9 + Math.floor(r() * 9)).padStart(2, "0")}:15:00-08:00`);
    const at = { ...audit, createdAt: placedAt, updatedAt: placedAt };
    const externalId = `${src.source.toUpperCase()}-${1000 + i}`;
    const id = src.source === "manual" ? `manual-${String(i).padStart(3, "0")}` : S.syncedDocId(src.source, externalId);
    const sync = src.source === "manual" ? { source: "manual" } : { source: src.source, externalId, syncedAt: placedAt };

    const lineCount = 1 + Math.floor(r() * 3);
    let subtotal = 0;
    const lines = [];
    for (let l = 0; l < lineCount; l++) {
      const p = catalog[Math.floor(r() * catalog.length)];
      const quantity = p.category === "Boards" ? 1 : 1 + Math.floor(r() * 3);
      subtotal += p.price * quantity;
      lines.push({ name: p.name, variantId: `${p.id}-default`, quantity, unitPrice: p.price, ...sync, ...at });
    }
    const shipping = src.source === "manual" ? 0 : 495;
    const tax = Math.round(subtotal * 0.0925);
    const total = subtotal + shipping + tax;
    const fees = Math.round(total * src.feeRate) + src.feeFixed;
    const customer = customers[Math.floor(r() * customers.length)];

    const status = STATUSES[i % STATUSES.length];
    await put(`${root}/orders/${id}`, S.order, {
      channel: src.channel, status, currency: "USD",
      subtotal, discount: 0, shipping, tax, fees, total, placedAt,
      ...(tagsFor(i).length ? { tags: tagsFor(i) } : {}),
      customerId: customer.id, customerName: customer.name, ...S.summarizeItems(lines.map((l) => ({ name: l.name, quantity: l.quantity, variantId: l.variantId }))),
      ...(EVENTS.find((e) => dayNum >= e.from && dayNum <= e.to) ? { eventId: EVENTS.find((e) => dayNum >= e.from && dayNum <= e.to)!.id } : {}),
      ...sync, ...at,
    });
    for (const [n, line] of lines.entries()) await put(`${root}/orders/${id}/lines/${n + 1}`, S.orderLine, line);

    // The same rule the server applies: only paid, shipped or completed orders are sales.
    const derived = S.entriesForOrder(id, { status, total, fees, currency: "USD", channel: src.channel }, date);
    for (const e of [derived.income, derived.fee]) {
      if (!e) continue;
      const entryId = e.type === "income" ? S.incomeEntryId(id) : S.feeEntryId(id);
      await put(`${root}/transactions/${entryId}`, S.transaction, { ...e, auto: true, ...at });
      ledger.push(e);
    }

    if (derived.income) {
      const c = spend.get(customer.id) ?? { total: 0, count: 0 };
      spend.set(customer.id, { total: c.total + total, count: c.count + 1 });
    }
  }

  for (const c of customers) {
    const s = spend.get(c.id) ?? { total: 0, count: 0 };
    await put(`${root}/customers/${c.id}`, S.customer, {
      name: c.name, email: `${c.name.toLowerCase().replace(" ", ".")}@example.com`,
      lifetimeSpend: s.total, orderCount: s.count, ...audit,
    });
  }

  // Expenses shaped like the owner's financial planner: a pin order, supplies bought in packs, and running costs.
  const pinLine = (productId: string, name: string, unitCost: number, mold: number) => ({ productId, name, quantity: 50, unitCost, mold, backStamp: 400 });
  const pinOrder = {
    manufacturer: "Olivia QY",
    lines: [pinLine("pin-02", "Australian Shepherd pin", 90, 7000), pinLine("pin-11", "Husky pin", 62, 6000), pinLine("pin-01", "Corgi pin", 50, 6000), pinLine("pin-05", "Shiba Inu pin", 50, 6000)],
    shipping: 10186,
  };
  const expenses: { date: string; categoryId: string; description: string; amount: number; vendor?: string; pinOrder?: typeof pinOrder; supply?: { units: number; unitName: string } }[] = [
    { date: "2026-12-02", categoryId: "pin-production", description: "Pin order: 1.25 inch, four designs", amount: S.pinOrderTotal(pinOrder), vendor: "Olivia QY", pinOrder },
    { date: "2026-12-03", categoryId: "packaging", description: "Thank-you cards", amount: 4665, vendor: "GotPrint", supply: { units: 250, unitName: "card" } },
    { date: "2026-12-03", categoryId: "backing-cards", description: "Backing cards, 2 x 3.5 inch", amount: 4517, vendor: "GotPrint", supply: { units: 250, unitName: "card" } },
    { date: "2026-12-05", categoryId: "packaging", description: "Locking pin backs, 5 packs", amount: 3328, vendor: "Amazon", supply: { units: 350, unitName: "pin back" } },
    { date: "2026-12-08", categoryId: "packaging", description: "Bubble mailers", amount: 2843, vendor: "Amazon", supply: { units: 100, unitName: "mailer" } },
    { date: "2026-12-10", categoryId: "tools", description: "Photo light box", amount: 2951, vendor: "Amazon" },
    { date: "2026-12-11", categoryId: "postage", description: "Postage top-up", amount: 15000, vendor: "USPS" },
    { date: "2026-12-14", categoryId: "ads", description: "Instagram ads", amount: 2500, vendor: "Meta" },
  ];
  for (const [i, x] of expenses.entries()) {
    const e = { type: "expense" as const, currency: "USD", ...x };
    await put(`${root}/transactions/expense-${i + 1}`, S.transaction, { ...e, ...audit });
    ledger.push(e);
  }

  // Pre-computed totals. With the functions emulator running, the server
  // recomputes these from the entries above and arrives at the same numbers.
  const days = [...new Set(ledger.map((e) => e.date))].sort();
  for (const day of days) {
    await put(`${root}/stats/${S.dailyStatId(day)}`, S.stat, {
      period: "daily", key: day, currency: "USD", ...S.summarize(ledger.filter((e) => e.date === day)), updatedAt: EPOCH,
    });
  }
  for (const month of [...new Set(days.map(S.monthOf))]) {
    await put(`${root}/stats/${S.monthStatId(month)}`, S.stat, {
      period: "month", key: month, currency: "USD", ...S.summarize(ledger.filter((e) => S.monthOf(e.date) === month)), updatedAt: EPOCH,
    });
  }

  await put(`${root}/partners/shelter`, S.partner, {
    name: "Example Animal Shelter", type: "charity", contactName: "Robin Rescue",
    contactEmail: "robin.rescue@example.com", ...audit,
  });
  await put(`${root}/partnerships/december-giving`, S.partnership, {
    partnerId: "shelter", title: "December giving: 20% of dog pin sales", status: "active",
    terms: "20% of every dog pin sold in December is donated.", startsOn: "2026-12-01", endsOn: "2026-12-31", ...audit,
  });
  const deliverables = [
    ["announce", "Announce the partnership on social", "us", true, "2026-12-01"],
    ["logo", "Send logo and blurb for our shop page", "partner", true, "2026-12-03"],
    ["donate", "Send the December donation", "us", false, "2027-01-08"],
    ["recap", "Share a thank-you recap post", "partner", false, "2027-01-15"],
  ] as const;
  for (const [id, title, owedBy, done, dueOn] of deliverables) {
    await put(`${root}/partnerships/december-giving/deliverables/${id}`, S.deliverable,
      { businessId: PIN, title, owedBy, done, dueOn, ...audit });
  }

  await put(`${root}/campaigns/december-giving`, S.campaign,
    { name: "December giving", startsOn: "2026-12-01", endsOn: "2026-12-31", ...audit });
  const posts = [
    [14, "instagram", "published", "Meet the pack: all fourteen dog pins in one photo."],
    [15, "facebook", "scheduled", "Halfway through December giving. Thank you!"],
    [16, "instagram", "scheduled", "New this week: the large pin board."],
    [17, "instagram", "draft", "Behind the scenes: packing orders."],
    [18, "pinterest", "draft", "Pin board styling ideas."],
    [19, "instagram", "idea", "Customer photo roundup"],
    [20, "facebook", "idea", "Last order dates for the holidays"],
  ] as const;
  for (const [dayNum, platform, status, caption] of posts) {
    await put(`${root}/socialPosts/post-12-${dayNum}`, S.socialPost, {
      platform, status, caption, campaignId: "december-giving", scheduledFor: ts(`2026-12-${dayNum}T10:00:00-08:00`),
      ...(status === "published" ? { metrics: { likes: 184, comments: 12, reach: 2310 } } : {}), ...audit,
    });
  }

  await put(`${root}/brand/profile`, S.brand, {
    colors: { surface: "#f9f9f7", ink: "#3a3532", accent: "#bf5249", honey: "#e9a75f", link: "#10407b" },
    fonts: { serif: "EB Garamond" }, voice: "Warm, lowercase, a little playful.", ...audit,
  });
  // No sample media: a library entry needs a real file behind it, and the seed uploads none.
  await put(`${root}/legalDocs/sellers-permit`, S.legalDoc, {
    title: "Seller's permit", type: "permit", parties: ["Sample Pin Shop"], effectiveOn: "2025-07-01",
    expiresOn: "2027-06-30", reminderDays: 60, ...audit,
  });
  await put(`${root}/legalDocs/market-stall-agreement`, S.legalDoc, {
    title: "Market stall agreement", type: "contract", parties: ["Sample Pin Shop", "Example Makers Market"],
    effectiveOn: "2026-10-01", expiresOn: "2027-01-31", reminderDays: 30, ...audit,
  });

  await put(`${root}/connections/square`, S.connection,
    { status: "connected", accountLabel: "Sample Pin Shop (sandbox)", scopes: ["ORDERS_READ", "ITEMS_READ"], lastSyncAt: EPOCH, updatedAt: EPOCH });
  await put(`${root}/connections/etsy`, S.connection,
    { status: "connected", accountLabel: "SamplePinShop", lastSyncAt: EPOCH, updatedAt: EPOCH });
  await put(`${root}/connections/meta`, S.connection, { status: "disconnected", updatedAt: EPOCH });
  await put(`${root}/syncRuns/square-2026-12-14`, S.syncRun,
    { provider: "square", startedAt: EPOCH, finishedAt: EPOCH, status: "succeeded", counts: { orders: 12 } });

  await put(`${root}/assistantThreads/welcome-${OLIVE.uid}`, S.assistantThread,
    { ownerUid: OLIVE.uid, title: "How did last week go?", createdAt: EPOCH, lastActivityAt: EPOCH });
  await put(`${root}/assistantThreads/welcome-${OLIVE.uid}/messages/1`, S.assistantMessage,
    { ownerUid: OLIVE.uid, role: "user", text: "How did last week go?", createdAt: EPOCH });
  await put(`${root}/auditLog/seed`, S.auditEntry,
    { actor: SEEDER, action: "create", path: root, summary: "Sample data loaded", at: EPOCH });
}

// ---------------------------------------------- business 2: unrelated, small

const TEA = "biz-tea-cart";

async function seedTeaCart() {
  const root = `businesses/${TEA}`;
  await put(root, S.business,
    { name: "Sample Tea Cart", currency: "USD", timezone: "America/New_York", ownerUid: TAO.uid, ...audit });
  await seedMembers(TEA, "Sample Tea Cart", [[TAO, "owner"]]);
  await put(`${root}/dashboards/${TAO.uid}`, S.dashboard, dashboardDoc());
  await put(`${root}/locations/cart`, S.location, { name: "The cart", ...audit });
  await put(`${root}/products/oolong`, S.product, { name: "Oolong, 50g tin", status: "active", category: "Tea", ...audit });
  await put(`${root}/variants/oolong-default`, S.variant, { productId: "oolong", sku: "TEA-OOL-50", price: 1800, cost: 700, currency: "USD", ...audit });
  await put(`${root}/orders/manual-001`, S.order, {
    channel: "market", status: "completed", currency: "USD", subtotal: 1800, total: 1800,
    placedAt: ts("2026-12-05T11:00:00-05:00"), ...audit,
  });
  await put(`${root}/orders/manual-001/lines/1`, S.orderLine, { name: "Oolong, 50g tin", quantity: 1, unitPrice: 1800, ...audit });
  const teaSale = S.entriesForOrder("manual-001", { status: "completed", total: 1800, currency: "USD", channel: "market" }, "2026-12-05").income!;
  await put(`${root}/transactions/${S.incomeEntryId("manual-001")}`, S.transaction, { ...teaSale, auto: true, ...audit });
  for (const [id, period, key] of [[S.dailyStatId("2026-12-05"), "daily", "2026-12-05"], [S.monthStatId("2026-12"), "month", "2026-12"]] as const) {
    await put(`${root}/stats/${id}`, S.stat, { period, key, currency: "USD", ...S.summarize([teaSale]), updatedAt: EPOCH });
  }
  await put(`${root}/partnerships/placeholder`, S.partnership, { partnerId: "none", title: "Farmers market slot", status: "proposed", ...audit });
  await put(`${root}/partnerships/placeholder/deliverables/apply`, S.deliverable,
    { businessId: TEA, title: "Submit application", owedBy: "us", done: false, dueOn: "2027-01-20", ...audit });
}

await seedPeople();
await seedGuestList();
await seedPinShop();
await seedTeaCart();
console.log(`Seeded ${written} documents and ${PEOPLE.length} sign-ins into ${PROJECT_ID} (emulator).`);
console.log(`Sign in on the emulator with any of:\n${PEOPLE.map((p) => `  ${p.email}`).join("\n")}\nPassword: ${PASSWORD}`);
