# Data model

The single definition of every document shape is the zod schema in
[`packages/schema`](../packages/schema/src). Security rules are in
[`firebase/firestore.rules`](../firebase/firestore.rules) and
[`firebase/storage.rules`](../firebase/storage.rules). This page explains them.

## Running it locally

Needs Node 22+ and Java 21+ (the emulators are Java programs).

```bash
npm install
```

```bash
npm run dev
```

`npm run dev` starts the emulators and loads the sample data. The emulator UI
is at http://127.0.0.1:4000. To run the two steps separately use
`npm run emulators` and, in a second terminal, `npm run seed`.

```bash
npm test
```

`npm test` starts its own emulators, runs every rule test and shuts down.
`npm run test:functions` does the same for the bookkeeping functions.

The project id is `demo-sbm`. The `demo-` prefix tells the Firebase tools this
is not a real project, so nothing can reach a live one.

Sample sign-ins (emulator only, password `local-emulator-only`):

| Email | Role |
|---|---|
| `olive.owner@example.com` | owner of Sample Pin Shop |
| `sid.staff@example.com` | staff of Sample Pin Shop |
| `vera.viewer@example.com` | viewer of Sample Pin Shop |
| `tao.owner@example.com` | owner of Sample Tea Cart (a separate business) |

## Conventions

- **Audit fields** on every client-writable document: `createdAt`, `updatedAt`,
  `createdBy`, `updatedBy`. Rules require `createdBy`/`updatedBy` to be the
  caller and the timestamps to be the server time; `createdBy` and `createdAt`
  cannot change afterwards.
- **Money** is an integer in minor units (cents) with an ISO 4217 `currency`.
  Rules reject floats.
- **Dates**: instants are Firestore Timestamps; date-only values are
  `YYYY-MM-DD` strings.
- **Synced records** carry `source` (`manual`, `square`, `etsy`, `meta`),
  `externalId` and `syncedAt`, with document id `{source}_{externalId}` so a
  repeated sync overwrites. Clients can only create `manual` records and can
  never change those three fields.
- **Soft delete**: staff set `deletedAt`. Only an owner can hard-delete.
- **Server only** means every client write is denied; Cloud Functions write
  through the Admin SDK.

## Collections

| Path | Schema | Read | Write |
|---|---|---|---|
| `users/{uid}` | `user` | self | self |
| `users/{uid}/memberships/{b}` | `membership` | self | server only |
| `allowedEmails/{email}` | none (`note` only) | own address only | console / Admin SDK only |
| `squareMerchants/{id}`, `oauthStates/{state}`, `syncRequests/{id}`, `businesses/{b}/tokens/{provider}` | connector internals, see [connectors.md](connectors.md) | none | server only |
| `businesses/{b}` | `business` | members | owner (`ownerUid` fixed) |
| `…/members/{uid}` | `member` | members | owner |
| `…/dashboards/{uid}` | `dashboard` | that user | that user |
| `…/products/{id}` | `product` | members | staff |
| `…/variants/{id}` | `variant` (has `productId`) | members | staff |
| `…/locations/{id}` | `location` | members | staff |
| `…/stockLevels/{variantId}_{locationId}` | `stockLevel` | members | staff |
| `…/stockMovements/{id}` | `stockMovement` | members | staff, create only |
| `…/orders/{id}` | `order` | members | staff |
| `…/orders/{id}/lines/{id}` | `orderLine` | members | staff |
| `…/events/{id}` | `event` | members | staff (delete: owner) |
| `…/groups/{id}` | `productGroup` | members | staff (delete: staff) |
| `…/packingGroups/{id}` | `packingGroup` (`pins`, `boards` and `stickers` start in code and are saved when changed) | staff and owners | owners |
| `…/goals/{every}_{metric}` | `goal` | staff and owners | owners |
| `…/customers/{id}` | `customer` | members | staff (totals server only) |
| `…/partners/{id}` | `partner` | members | staff |
| `…/partnerships/{id}` | `partnership` | members | staff |
| `…/partnerships/{id}/deliverables/{id}` | `deliverable` | members | staff |
| `…/socialPosts/{id}` | `socialPost` | members | staff (`metrics` server only) |
| `…/campaigns/{id}` | `campaign` | members | staff |
| `…/mediaAssets/{id}` | `mediaAsset` | members | staff |
| `…/brand/profile` | `brand` | members | staff |
| `…/transactions/{id}` | `transaction` | staff | staff create; owner edit, delete. Entries marked `auto` are server only |
| `…/categories/{id}` | `category` | staff | owner |
| `…/legalDocs/{id}` | `legalDoc` | staff | owner |
| `…/connections/{provider}` | `connection` | members | server only |
| `…/syncRuns/{id}` | `syncRun` | members | server only |
| `…/stats/{id}` | `stat` | staff | server only |
| `…/auditLog/{id}` | `auditEntry` | owner | server only |
| `…/assistantUsage/{YYYY-MM}` | `assistantUsage` | owner | server only |
| `…/assistantThreads/{id}` | `assistantThread` | thread owner | server only |
| `…/assistantThreads/{id}/messages/{id}` | `assistantMessage` | thread owner | server only |

"members" is any role; "staff" means staff or owner. `…` stands for
`businesses/{b}`.

Platform OAuth tokens are never stored in Firestore. `connections` holds
status only; tokens belong in Secret Manager.

## Roles and ownership

Access is decided by `businesses/{b}/members/{uid}.role`.

A business names one **primary owner** in `businesses/{b}.ownerUid`. That
person's member document cannot be deleted or demoted from a client, and
`ownerUid` cannot be changed from a client. This is how the "never remove the
last owner" rule is enforced: rules cannot count documents, so instead one
owner is made permanent. Other owners can be added and removed freely.
Transferring primary ownership is a server-side operation.

`users/{uid}/memberships/{b}` is a server-written copy of each person's roles,
kept by a function whenever a `members` record changes. The app reads it to
know which businesses to offer; it grants nothing by itself.

Creating a business: a signed-in user writes the business document with
`ownerUid` set to themselves and their own `owner` member document, either in
one batch or one after the other.

**Guest list.** Only a person whose sign-in address is on the guest list, and
confirmed (`email_verified`), may create a business. The list is
`allowedEmails/{address in lower case}`, written from the console or the Admin
SDK. Anyone can get an account (Google sign-in creates one automatically, and
the public API key allows email sign-up), but with no business and no
membership they reach nothing. The app's `StartGate` screen shows "invite-only"
or "confirm your email" instead of the setup form; the rules enforce it.
Sample data lists `olive.owner@`, `tao.owner@` and `new.owner@example.com`;
`outsider@example.com` is not listed.

## Document reads inside rules

Each rule evaluation is allowed a limited number of extra document reads.

| Operation | Reads |
|---|---|
| Everything except the rows below | 1 (the caller's member document) |
| Member create, update, delete | 2 (member document, business document) |
| Business create | 1 (guest list entry) |
| Storage requests | 1 (member document, cross-service) |
| `users/*`, default deny | 0 |

Assistant messages repeat `ownerUid` from their thread so reading a message
needs no extra lookup.

## Inventory groups

A group (`groups/{id}`: name and one of 25 icons, `GROUP_ICONS` in the schema)
sorts products on the inventory page: pins, boards, stickers. A product is in
at most one group, through `groupId` on the product. Syncs never write
`groupId`, so a synced product stays where a person put it. Deleting a group
unlinks its products and does not delete them. The icon list lives in the
schema and in the security rules, and a rules test checks the two agree.

## Events

An event (`events/{id}`: name, optional location, start, optional end, notes) is
a craft fair, market or pop-up. A person links an order to it with `eventId` on
the order, from the order's page or when entering it by hand. Syncs never write
`eventId`, so a Square or Etsy order stays linked. The events page shows each
event's totals, worked out in the app from its linked orders: **orders** is
every live linked order (unpaid included); **revenue** is the total of those
that are paid, shipped or completed. Cancelled, refunded, merged-copy and
deleted orders count for neither. Deleting an event (owners only) unlinks its
orders. Filtering the Orders list by event and by item at once matches the item
in the app, because one query cannot filter on both without an index for every
pairing.

## Item summary on orders

Every order carries `itemCount` (total quantity), `items` (distinct items with
quantity) and `itemKeys` (what the item filter matches: the inventory variant
id, or `name:<lowercased name>` for items not linked to inventory). The Square
and Etsy syncs and hand-entered orders write them with `summarizeItems`
(`packages/schema/src/items.ts`) at the same time as the lines. The first sync
after this shipped fills them in on existing orders (`backfillOrderItems`).

## How the app changes stock and orders

- **Selling by hand** writes the order, its lines, one `sale` stock movement
  per item and the new stock levels in a single transaction.
- **Cancelling** an order entered by hand reverses whatever stock that order's
  movements took, as `return` movements, in the same transaction that changes
  the status.
- **Adjusting stock** reads the current count inside a transaction, so two
  people adjusting the same item at once cannot overwrite each other.
- **Choosing a location** (the pill in the inventory list) saves `locationId`
  on the variant and, in the same transaction, moves stock counted by hand to
  that place as `transfer` movements. Counts that came from Square stay where
  they are, because the next sync would write them again; for those products
  the location is only a note of where you keep them. Syncs never write
  `locationId`.
- **Synced orders** (Square, Etsy) are read-only for status in the app; only
  team notes can be edited. Their status belongs to the platform.

## How the books are kept

Two Cloud Functions in [`functions/src`](../functions/src) do the bookkeeping,
using rules shared with the app in
[`packages/schema/src/ledger.ts`](../packages/schema/src/ledger.ts).

1. **When an order changes**, its ledger entries are made to match it. A paid,
   shipped or completed order has one income entry (`income-{orderId}`) and,
   if the platform charged a fee, one fee entry (`fee-{orderId}`). An unpaid,
   cancelled, refunded or deleted order has neither. These entries carry
   `auto: true`; nobody can create, edit or delete them by hand.
2. **When a ledger entry changes**, the totals for its day and month
   (`stats/daily_YYYY-MM-DD`, `stats/month_YYYY-MM`) are recomputed from the
   entries, inside a transaction.

Amounts are always positive; the entry's type says which way the money moved.
"Kept" is sales minus refunds, platform fees and expenses. Payouts are the
business's own money moving between accounts and are not counted.

When an order changes, the server also recomputes the order count and
lifetime spend of the client it is linked to (`customerId`), counting only
sales.

Both functions are safe to run twice for the same event.

## Queries and indexes

Composite indexes are in
[`firebase/firestore.indexes.json`](../firebase/firestore.indexes.json).

| Screen | Query | Index |
|---|---|---|
| Orders inbox by status | `orders` where `status ==` order by `placedAt desc` | `status, placedAt desc` |
| Orders by status and channel | `orders` where `status ==`, `channel ==` order by `placedAt desc` | `status, channel, placedAt desc` |
| Orders by channel | `orders` where `channel ==` order by `placedAt desc` | `channel, placedAt desc` |
| Customer history | `orders` where `customerId ==` order by `placedAt desc` | `customerId, placedAt desc` |
| Orders at an event (alone, or with status and/or channel) | `orders` where `eventId ==`, optionally `status ==`, `channel ==`, order by `placedAt desc` | `eventId, [status], [channel], placedAt desc` |
| Orders in a date and time range | any of the above plus `placedAt >=` / `<=` | none extra: the range is on the field already sorted by |
| Orders containing an item (alone, or with status and/or channel) | `orders` where `itemKeys array-contains`, optionally `status ==`, `channel ==`, order by `placedAt desc` | `itemKeys (contains), [status], [channel], placedAt desc` |
| Money by type | `transactions` where `type ==` order by `date desc` | `type, date desc` |
| Money by category | `transactions` where `categoryId ==` order by `date desc` | `categoryId, date desc` |
| Low stock | `stockLevels` where `locationId ==` order by `quantity asc` | `locationId, quantity` |
| Stock history | `stockMovements` where `variantId ==` order by `createdAt desc` | `variantId, createdAt desc` |
| Content calendar | `socialPosts` where `status ==` order by `scheduledFor` | `status, scheduledFor` |
| Calendar by platform | `socialPosts` where `platform ==` order by `scheduledFor` | `platform, scheduledFor` |
| Partner deadlines | collection group `deliverables` where `businessId ==`, `done ==` order by `dueOn` | `businessId, done, dueOn` (group) |
| My assistant chats | `assistantThreads` where `ownerUid ==` order by `lastActivityAt desc` | `ownerUid, lastActivityAt desc` |
| Chat messages | `messages` where `ownerUid ==` order by `createdAt` | `ownerUid, createdAt` |
| Money ledger | `transactions` where `date >=`, `date <=` order by `date desc` (optionally `type ==`) | automatic, or `type, date desc` |
| Money totals | `stats` by document id range (`daily_YYYY-MM-*`, `month_YYYY-*`) | automatic |
| Client history | `orders` where `customerId ==` order by `placedAt desc` | `customerId, placedAt desc` |
| All deliverables | collection group `deliverables` where `businessId ==` order by `dueOn` | `businessId, dueOn` (group) |
| Legal documents | `legalDocs` (all, sorted in the app so documents with no expiry are included) | none |

Three query rules follow from the security rules:

- The `deliverables` collection group query **must** filter on `businessId`.
- Assistant thread and message lists **must** filter on `ownerUid`.
- No other collection group query is permitted.

## Storage

`businesses/{b}/{area}/…`

| Area | Read | Write | Allowed files |
|---|---|---|---|
| `media` | members | staff | images, documents, video |
| `products` | members | staff | images |
| `brand` | members | staff (owner deletes) | images, documents |
| `legal` | staff | owner | images, documents |
| `assistant/{uid}` | that user | that user, create only | images, documents |

Limits: images 15 MB, documents 25 MB, video 200 MB. Anything else is refused.

## Known limits

- **Dashboard widget entries.** Rules cannot loop over a list, so they cap
  each layout at 40 entries and restrict the top-level keys, but the shape of
  each `{widgetId, x, y, w, h}` entry is checked only by the `dashboard` zod
  schema in the app.
- **Stock levels** are directly writable by staff. The app always changes a
  level and writes its `stockMovements` entry in one transaction, but the rules
  do not force that pairing. Once Cloud Functions exist, quantity changes
  should go through a function so it cannot be skipped.
- **Totals are recomputed, not incremented.** Each change to a ledger entry
  re-reads that day's and that month's entries. This is simple and cannot
  drift, but a month with many thousands of entries would make each change
  slower and cost more reads; revisit if a business gets that large.
- **An order's sale date is the day it was placed**, in the business's time
  zone, even if it was paid later.
- **Refunded orders drop out of sales** entirely; partial refunds are recorded
  by hand as refund entries.
- **Profit per product is not computed.** It needs each item's cost recorded
  at the time of sale, which order lines do not yet carry.
- **Media files are never deleted from storage by the app.** Removing a file from the library hides it; an owner can clear storage by hand.
- **Thumbnails are the original image.** There is no resizing yet, so a library of very large photos loads slowly.
- **Scheduled posts are reminders.** Nothing is published to a platform until the Meta connector exists.
- **Legal reminders show in the app only.** No email or push notification is sent.
- **The assistant** is covered in [assistant.md](assistant.md).
- **SKU uniqueness** is checked by the app against the loaded catalogue, not
  enforced by the rules.
