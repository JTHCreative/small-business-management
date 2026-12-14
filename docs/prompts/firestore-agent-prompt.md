# Agent prompt: Firestore foundation

Paste everything below the line into an agent session opened on this
repository. It is written to stand alone.

---

You are setting up the Firebase data layer for a multi-tenant small business
management app. Read `docs/PLAN.md` and `docs/design-system.md` first for
product context. Your job is the data foundation only: schema, security rules,
indexes, storage rules, emulator setup, seed data and tests. Do not build UI,
connectors or the assistant.

## Outcome

When you finish, a developer can clone the repo, run one command to start the
Firebase emulators with seed data, and run one command that proves the
security rules hold. Nothing is deployed to a live Firebase project.

## Hard constraints

- **Do not deploy.** No `firebase deploy`, no project creation, no changes to
  any live project. Everything runs against the local emulator suite. If a
  step seems to need a real project, stop and report it.
- **No secrets in the repo.** No service account keys, API keys or tokens.
  `.firebaserc` uses the placeholder project id `demo-sbm` (the `demo-` prefix
  keeps the emulators fully offline).
- **Tenant isolation is the top priority.** A user must never read or write
  another business's data. Treat any rule that could allow it as a failed task.
- **Default deny.** Rules end with a catch-all deny; every allowed path is
  explicit.
- Work on a feature branch and open no pull request unless asked.

## Files to produce

```
firebase.json                      emulators + rules/index file paths
.firebaserc                        placeholder project demo-sbm
firebase/firestore.rules
firebase/firestore.indexes.json
firebase/storage.rules
firebase/tests/*.test.ts           rule tests (@firebase/rules-unit-testing)
firebase/seed/seed.ts              loads sample data into the emulator
firebase/package.json              scripts: emulators, seed, test
packages/schema/src/*.ts           TypeScript types + zod validators per collection
docs/data-model.md                 the schema, written for humans
```

`packages/schema` is the single definition of each document shape; the web app
and Cloud Functions will both import it later.

## Data model

Conventions that apply to every collection:

- Every document has `createdAt`, `updatedAt` (server timestamps), `createdBy`,
  `updatedBy` (uid, or `system:<connector>` for synced writes).
- **Money** is an integer in minor units (cents) plus an ISO 4217 `currency`
  field. Never a float.
- **Dates** are Firestore Timestamps; date-only values are `YYYY-MM-DD` strings.
- **Synced records** carry `source` (`manual` | `square` | `etsy` | `meta`),
  `externalId`, `syncedAt`, and use the deterministic document id
  `{source}_{externalId}` so a repeated sync overwrites instead of duplicating.
- **Soft delete** with `deletedAt`; hard deletes are owner-only.
- Keep documents small. Anything unbounded (line history, messages, stock
  movements) is a subcollection, not an array.

Top level:

| Path | Purpose |
|---|---|
| `users/{uid}` | Profile, `preferences.theme` (`system`/`light`/`dark`), `lastBusinessId` |
| `users/{uid}/memberships/{businessId}` | Mirror of the user's role per business, for listing "my businesses". Server-written |
| `businesses/{businessId}` | Name, currency, timezone, assistant persona (name, avatar path, tone) |

Under `businesses/{businessId}/`:

| Collection | Notes |
|---|---|
| `members/{uid}` | `role`: `owner` \| `staff` \| `viewer`. The source of truth for access |
| `dashboards/{uid}` | That user's Home layout: `layouts` keyed by breakpoint (`lg`,`md`,`sm`), each a list of `{widgetId, x, y, w, h}`, plus per-widget `settings` |
| `products/{productId}` | Name, description, category, status, image paths |
| `products/{productId}/variants/{variantId}` | SKU, price, cost, per-channel external ids |
| `locations/{locationId}` | Stock-holding places (home studio, market stall) |
| `stockLevels/{variantId_locationId}` | Current quantity, reorder point |
| `stockMovements/{movementId}` | Append-only ledger: variant, location, delta, reason, order ref |
| `orders/{orderId}` | Channel, status, totals, fees, customer ref, fulfilment, placedAt |
| `orders/{orderId}/lines/{lineId}` | Variant ref, quantity, unit price, discounts |
| `customers/{customerId}` | Contact details, tags, notes, lifetime totals (server-written) |
| `transactions/{transactionId}` | Income / expense / fee / payout / refund, category, amount, date, linked order |
| `categories/{categoryId}` | Chart of accounts for transactions |
| `partners/{partnerId}` | Sponsors, charities, wholesalers, collaborators |
| `partnerships/{partnershipId}` | Agreement with a partner: terms, value, start/end, status |
| `partnerships/{partnershipId}/deliverables/{id}` | What is owed, by whom, due date, done flag |
| `socialPosts/{postId}` | Platform, caption, asset refs, status (`idea`/`draft`/`scheduled`/`published`), scheduledFor, metrics |
| `campaigns/{campaignId}` | Groups posts and products around a theme or date range |
| `mediaAssets/{assetId}` | Storage path, type, tags, dimensions, usage rights |
| `brand/profile` | Single doc: colours, fonts, logo refs, voice notes |
| `legalDocs/{docId}` | Type, parties, storage path, effective and expiry dates, reminder lead time |
| `connections/{provider}` | Status, account label, scopes, last sync time, last error. **Never a token** |
| `syncRuns/{runId}` | One record per connector run: counts, duration, errors |
| `assistantThreads/{threadId}` | Owner uid, title, last activity |
| `assistantThreads/{threadId}/messages/{messageId}` | Role, text, tool summaries |
| `stats/{statId}` | Pre-computed aggregates for Home widgets (e.g. `daily_2026-12-14`, `month_2026-12`) |
| `auditLog/{entryId}` | Who changed what; append-only |

Platform OAuth tokens live in Secret Manager, keyed by business and provider.
They are out of scope here; just make sure no rule or schema invites storing
them in Firestore.

## Security rules

Helper functions: `isSignedIn()`, `memberRole(businessId)` (reads
`businesses/{businessId}/members/{request.auth.uid}`), `isMember`, `isStaff`
(staff or owner), `isOwner`.

| Data | Read | Write |
|---|---|---|
| `users/{uid}` | That user | That user; cannot write `memberships` |
| `businesses/{id}` root doc | Members | Owner |
| `members` | Members | Owner; an owner cannot remove or demote the last owner |
| `dashboards/{uid}` | That user, if a member | That user, if a member |
| Operational data (products, stock, orders, customers, partners, social, media, brand) | Members | Staff and owner |
| `transactions`, `categories`, `legalDocs` | Staff and owner | Owner (staff may create transactions) |
| `connections`, `syncRuns`, `stats`, `auditLog` | Members (`auditLog`: owner) | **Server only** |
| `assistantThreads` and messages | The thread's owner uid | **Server only** |
| `stockMovements`, `auditLog` | as above | Create only; no update or delete from clients |

"Server only" means client rules deny all writes; Cloud Functions use the
Admin SDK, which bypasses rules.

Rules must also validate writes, not just authorize them:

- Required fields present and correctly typed; money fields are integers.
- `createdBy` equals the caller on create and is immutable afterwards, as is
  `createdAt`.
- Enum fields accept only listed values.
- Clients cannot set server-owned fields (`source` other than `manual`,
  `externalId`, `syncedAt`, customer lifetime totals).
- Dashboard layout arrays are capped (at most 40 widgets) and each entry has
  only the allowed keys.

Keep rule `get()` calls to at most one per request path where possible; note
in `docs/data-model.md` any place that needs more.

## Storage rules

Bucket layout `businesses/{businessId}/{area}/{file}` where area is `media`,
`brand`, `legal`, `products` or `assistant`.

- Read and write follow the same roles as the matching Firestore collection
  (`legal` is staff and owner to read, owner to write).
- Enforce content type and size: images up to 15 MB, PDFs and documents up to
  25 MB, video up to 200 MB. Reject everything else.
- Storage rules check membership with a cross-service Firestore lookup
  (`firestore.get`).

## Indexes

Add composite indexes for the queries the screens will run, and list each
query beside its index in `docs/data-model.md`. At minimum:

- Orders by `status` + `placedAt` desc; by `channel` + `placedAt` desc; by
  `customerId` + `placedAt` desc
- Transactions by `type` + `date` desc; by `categoryId` + `date` desc
- Stock levels by `locationId` + `quantity` asc (low stock)
- Social posts by `status` + `scheduledFor` asc; by `platform` + `scheduledFor`
- Legal docs by `expiresOn` asc; deliverables (collection group) by `done` +
  `dueOn` asc
- Stock movements by `variantId` + `createdAt` desc

Do not add indexes for queries nobody has described.

## Emulators and seed data

- Configure Auth, Firestore, Storage and Functions emulators plus the
  emulator UI in `firebase.json`.
- `seed.ts` creates two businesses so isolation is visible: a pin and pin
  board shop with about 16 products, a few dozen orders across `square`,
  `etsy` and `manual`, a month of transactions, one charity partnership with
  deliverables, a week of social posts and a default dashboard; and a second,
  unrelated business with minimal data. Create an owner, a staff member and a
  viewer for the first, and an owner for the second. Use obviously fake names
  and `@example.com` addresses.
- Seeding is idempotent: running it twice leaves the same data.

## Tests

Write rule tests that would fail if isolation or roles broke. Cover at least:

1. Signed-out users can read nothing.
2. A member of business A cannot read or write any collection in business B,
   including via collection group queries.
3. Viewer can read operational data, cannot write it, and cannot read
   transactions or legal docs.
4. Staff can write operational data and create transactions, cannot edit
   members, connections or legal docs.
5. Owner can manage members but cannot remove the last owner.
6. No client can write `connections`, `stats`, `syncRuns`, `auditLog` or
   assistant messages.
7. A user can read and write only their own dashboard and assistant threads.
8. Validation: float money rejected, unknown enum rejected, spoofed
   `createdBy` rejected, client-set `source: "square"` rejected.
9. Storage: wrong-business upload denied, oversized and wrong-type files
   denied, viewer upload denied.

## Definition of done

- [ ] `npm run emulators` starts cleanly and `npm run seed` loads data
- [ ] `npm test` passes, with every case above present
- [ ] Rules end in an explicit deny and contain no `allow read, write: if true`
- [ ] `packages/schema` types match `docs/data-model.md` and the seed data
      validates against them
- [ ] No credentials, real project ids or real personal data anywhere in the diff
- [ ] Nothing was deployed

## Report back

Finish with: what you built, the exact commands to run it, test results
(paste the summary line), any rule that needs more than one `get()`, any
decision you made that the plan did not cover, and anything you could not
verify.
