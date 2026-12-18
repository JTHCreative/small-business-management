# Connectors

How the app brings in data from other platforms. Square and Etsy are built
(read-only). Meta is not started. Shared pieces (careful saving, hand-set
fields, one sync per business, run records) are in
`functions/src/connectors/common.ts`.

## Square

### What it does

| From Square | Becomes | Notes |
|---|---|---|
| Locations (active) | `locations/square_<id>` | |
| Items | `products/square_<id>` | Items gone from Square are archived, never deleted |
| Variations | `variants/square_<id>` | No SKU in Square: `SQ-<last 8 of id>` |
| Stock counts (in stock) | `stockLevels/square_<variation>_square_<location>` | Fractions rounded down. A reorder point set in the app survives syncs |
| Customers on orders | `customers/square_<id>` | Taken from the order, or (as Square usually does it) from its payment. **Named profiles only**: Square's blank "instant profiles" from card taps are skipped, and those sales stay "Walk-up sale" |
| Orders | `orders/square_<id>` and `lines/square_<uid>` | Drafts and refund records skipped. Card fees and refunded amounts come from each order's payments |

**How Square reports refunds and fees** (found by testing against the
sandbox, not obvious from the docs): the original sale never changes. The
refund shows on its **payment** (`refunded_money`), and Square adds a separate
"return" order with no items whose `returns[].source_order_id` points at the
sale. Card fees are also on the payment (`processing_fee`), not the order. So
each sale's payments are fetched (a tender's id is its payment's id), return
orders are never imported, and a return order makes the sync fetch the sale it
refers to again, even if that sale is older than the sync window.

Order status: CANCELED → cancelled; refunded down to zero → refunded;
COMPLETED → completed; OPEN with a payment → paid; otherwise open. The total is
the sale minus what was refunded, so a partial refund lowers the income. Money then follows by itself:
the ledger functions book income and fees for paid, shipped and completed
orders, on the business's local day.

Square's own stock counts are the truth for Square variants; Square sales do
not write stock movements here.

The first sync reaches back 365 days for orders. Later syncs fetch orders
updated since the last one, minus 3 days, because Square fills in card fees a
little after the sale.

### Changes made by hand

On a Square order, a person can set the **status** (status menu) or the
**client** (client picker) in the app. The order then carries
`statusSetByHand` / `clientSetByHand`, and syncs leave those fields alone.
Square itself is never changed. "Follow Square again" removes both markers
and sets `refetch`, so the next sync reads the order afresh even if it is
older than the sync window; the app also asks for a sync straight away.

### How it stays current

- **Connect** (owner): `squareConnect` returns Square's approval page; Square
  sends the person to `/api/square/oauth-callback` (Hosting rewrite to
  `squareOAuthCallback`), which stores the pass and asks for the first sync.
- **Webhooks**: Square posts to `/api/square/webhook` (`squareWebhook`). The
  signature is checked against `SQUARE_WEBHOOK_URL` and the signature key
  before anything is read. Order, inventory, catalogue, payment and refund
  events ask for a sync; `oauth.authorization.revoked` disconnects.
- **Nightly** at 03:17 Los Angeles time (`squareNightly`), as a safety net.
- **Sync now** (owners and staff): `squareSyncNow`.
- Every request becomes a `syncRequests` document; `onSyncRequested` runs
  the sync and deletes the request. One sync per business at a time (a lease
  in the token document); a request during a run makes that run go round once
  more.
- **Disconnect** (owner): cancels the pass with Square, removes it, keeps the
  imported data.

### Where things are kept

| Path | Holds | App access |
|---|---|---|
| `businesses/{b}/connections/square` | Status, account name, last sync, last error | Members read |
| `businesses/{b}/syncRuns/{id}` | Each run: when, why, counts, errors | Members read |
| `businesses/{b}/tokens/square` | The access and refresh passes, **locked** with AES-256-GCM; sync cursor and lease | None |
| `squareMerchants/{merchantId}` | Which business a Square account feeds (one only) | None |
| `oauthStates/{state}` | One-time connect links, 15 minutes | None |
| `syncRequests/{id}` | Work queue | None |

The plan said passes would live in Secret Manager itself. Instead, the key
that locks them does (`CONNECTOR_TOKEN_KEY`), and the locked passes sit in
server-only documents. A copy of the database alone reveals no pass.

Square's passes last 30 days; a sync refreshes one with under 7 days left.

### Settings

Not secret, in `functions/.env` (defaults, local) and
`functions/.env.<project id>` (per project, committed):

| Name | Meaning |
|---|---|
| `SQUARE_ENVIRONMENT` | `sandbox` or `production` |
| `SQUARE_APPLICATION_ID` | From the Square Developer Dashboard (`not-set` disables Square) |
| `SQUARE_API_VERSION` | `default` uses the version set on the Square app |
| `APP_URL` | Where people land after connecting |
| `SQUARE_WEBHOOK_URL` | The exact webhook address registered with Square |

Secrets, in Secret Manager (the owner creates them in the browser, or they
are generated and stored without being shown):

| Name | What |
|---|---|
| `SQUARE_APPLICATION_SECRET` | Square app's application secret (OAuth) |
| `SQUARE_WEBHOOK_SIGNATURE_KEY` | From the webhook subscription |
| `CONNECTOR_TOKEN_KEY` | 32 random bytes, base64. Losing it means reconnecting Square |

### Setting up a Square app (owner, in the browser)

1. developer.squareup.com → sign in with the Square account → Applications →
   **+** → name it (for example "j+k adventures app").
2. **OAuth** page, for the environment in use (Sandbox or Production):
   Redirect URL = `https://<project>.web.app/api/square/oauth-callback`.
   Copy the Application ID (not secret) and the Application secret (secret:
   into Secret Manager as `SQUARE_APPLICATION_SECRET`).
3. **Webhooks → Subscriptions → Add**: URL
   `https://<project>.web.app/api/square/webhook`; events `order.created`,
   `order.updated`, `order.fulfillment.updated`, `inventory.count.updated`,
   `catalog.version.updated`, `payment.updated`, `refund.created`,
   `refund.updated`, `oauth.authorization.revoked`. Copy the signature key
   into Secret Manager as `SQUARE_WEBHOOK_SIGNATURE_KEY`.

### Tested

Against Square's **sandbox** on 2026-12-17 (real Square data, written into the
local emulators only): 2 items, 3 variations, stock counts, a customer, a paid
sale, an unpaid sale, a fully refunded sale and an older sale already in the
sandbox. Results matched: stock after sales, customer spend, $1.00 card fee
booked, the refunded sale out of Money, no duplicates on a second run. This
run found the refund and fee handling above; both were wrong before it.


`functions/tests/square.test.ts` drives the real code against a pretend
Square and the Firestore emulator (with the ledger functions running): the
connect steps, one-time links, one account per business, mapping, paging,
idempotent re-runs, refunds leaving Money, archived items, pruned lines,
expired passes, refreshing, the run lease, webhook signatures, revocation and
disconnecting. Not tested here: Square's real servers (the session network
does not reach them).

### Not yet

- **Fees on fully refunded sales.** Money drops both the income and the fee of
  a refunded sale. If Square keeps its card fee on a refund, Money shows that
  fee as zero. To check against a real refund.

- Write-back (stock to Square), phase 2, each change confirmed by a person.
- Square payouts as `payout` transactions.
- Removing imported data on disconnect.

## Etsy

Etsy Open API v3, read-only, scope `transactions_r` only. Code in
`functions/src/etsy/`, tests in `functions/tests/etsy.test.ts`.

### What it does

| From Etsy | Becomes | Notes |
|---|---|---|
| Receipts (orders) | `orders/etsy_<receipt id>`, lines `etsy_<transaction id>` | Filed once each, kept up to date (shipped, refunded, cancelled) |
| Payments | the order's `fees` | `amount_fees` minus `adjusted_fees` |
| Refunds | lower the order's total | Refunded to zero → refunded, out of Money |
| Buyer with a name | `customers/etsy_buyer_<user id>` | The receipt's name; email when Etsy shares it |
| Item SKU | the line's `variantId` | When a product with that SKU already exists (e.g. from Square) |

Status: canceled → cancelled; fully refunded → refunded; completed →
completed; paid → paid, or shipped once Etsy marks it shipped; otherwise open.

### The same sale recorded twice (merging)

Square's in-person sales are copied into Etsy by Etsy's Square integration.
Those Etsy copies are **imported**, marked `inPerson` when they match the
shop's rule, and **merged** into their Square twin. Matching
(`functions/src/connectors/duplicates.ts`) runs after every Square or Etsy
sync over the orders it touched and anything placed within two days:

- **In-person copies first** (`copyGap`): an Etsy order marked `inPerson`
  pairs with a same-amount sale on another platform placed from 3 minutes
  before it to 30 seconds after it. The amount may also equal that sale's
  total minus its shipping (Etsy copies a shipped Square website sale
  without Square's shipping). Closest pairs win, one to one, so several
  identical sales a minute apart each get their own copy. Merged
  automatically.
- **Strong**: same total, on different platforms, within 15 minutes, and the
  same items (by linked product, else name). Merged automatically when it is
  the one and only strong match on both sides (`mergeKind: "auto"`).
- **Weak**: same total within 36 hours. Only suggested
  (`possibleDuplicateOf` on the copy); a person presses Merge or Not the same.
- Never paired: same platform, cancelled, already merged, or a pair a person
  dismissed or unmerged (`notDuplicateOf`).

The order that counts is the platform the sale happened on: Square, then
Etsy, then hand-entered. The copy gets `mergedInto`; the main order lists it
in `mergedFrom`. A copy is not a sale in Money or client totals, but its own
fee still counts. A copy's income can show for a moment before the merge
lands. Stock is not changed by merging. Thresholds are first guesses: tune
them once real Etsy copies have been seen.

In the app: Merge / Not the same on a suggestion, "Merge with another
order…" on any order (same amounts listed first; choose which counts),
Unmerge on either side, merged copies hidden from the Orders list, and a
"possible duplicates to review" banner fed by its own query.

**Found in the live shop (2026-12-17 look-first run, 37 orders):** Etsy sends
no field referring to Square, so matching is by amount and time. In-person
copies are exactly the orders paid `other` with no shipment (26); online sales
are paid `cc` with a shipment or awaiting one (11). Etsy fills an address in on
copies, so "no address" cannot be used. Copies landed 6 to 13 seconds after
their Square sale. A dry run (no writes) paired 25 of 26; the 26th was a
shipped website sale whose Square total included $7.00 shipping, now handled.
Square sales now record `shipping` from service charges.

### Look first, then import

Etsy documents no marker for orders "sold in person" through Square. So after
connecting, a business is in **look-first** mode
(`businesses/{b}/connectorSettings/etsy.importEnabled` absent): each run
records in its `syncRuns` document what up to 150 recent orders look like
(`preview`: date, total, status, payment method, receipt type, shipped, has a
shipping address, number of shipments and items; `paymentMethods`; and
`previewKeys`, every field name Etsy sent) and imports nothing. No names,
emails, addresses or item names are recorded. The rule is then set from real
data, with the owner, in the same settings document:

```json
{ "importEnabled": true, "inPersonRule": { "paymentMethods": ["other"], "noShippingAddress": true } }
```

Every condition given must hold (`paymentMethods`, `receiptTypes`,
`noShippingAddress`); an empty rule skips nothing. Skipped orders are counted
in each run (`inPerson`); they are merged, not skipped (see above). The settings document survives reconnecting.

### How it stays current

- **Connect** (owner): OAuth 2.0 with PKCE. `etsyConnect` returns Etsy's
  approval page; Etsy sends the person to `/api/etsy/oauth-callback`
  (Hosting → `etsyOAuthCallback`). The shop comes from
  `/v3/application/users/{user id}/shops` (the user id is the access token's
  prefix). One shop feeds one business (`etsyShops/{shop id}`).
- **Passes**: access lasts 1 hour, refresh about 90 days; each sync renews.
  A refused renewal marks the connection "Needs reconnecting".
- **Every request** sends `x-api-key: <keystring>:<shared secret>`.
- **Webhook**: `/api/etsy/webhook` (`etsyWebhook`) for `order.paid`,
  `order.shipped`, `order.delivered`, `order.canceled`. Checked the "Standard
  Webhooks" way (headers `webhook-id`, `webhook-timestamp`,
  `webhook-signature`; HMAC-SHA256 of `id.timestamp.body` with the `whsec_`
  secret; 5-minute window). The shop is taken from `shop_id` or the
  `resource_url`. Etsy's docs were reported inaccurate about this payload at
  launch: check the first real delivery in the function logs.
- **Every 3 hours** (`etsyChecks`): a safety net.
- **Disconnect** (owner): forgets the pass and the shop link, keeps the data
  and the look-first decision. Etsy has no revoke call; the owner can remove
  the app in Etsy account settings, Apps.

### Secrets (all in Secret Manager)

| Name | What |
|---|---|
| `ETSY_KEYSTRING` | The app's keystring (also its OAuth client id) |
| `ETSY_SHARED_SECRET` | The app's shared secret |
| `ETSY_WEBHOOK_SECRET` | The webhook subscription's signing secret (`whsec_…`) |

`CONNECTOR_TOKEN_KEY` locks Etsy's passes as it does Square's.

### Etsy app

"jk-small-business-manager", status Approved (Seller Apps), 10 requests a
second and 10,000 a day. Callback URL:
`https://small-business-manager-e879e.web.app/api/etsy/oauth-callback`.
Webhook subscription for order.paid, order.shipped, order.delivered and
order.canceled. Etsy delivers through Svix (user agent "Svix-Webhooks"),
which signs as described above; verified on 2026-12-18 with a test event
(accepted, sync started 9 seconds later). Every call to the webhook appears in
Google Cloud's request log for the `etsywebhook` service, even when the
function itself writes nothing.

### Not tested

Etsy's real servers (no sandbox exists, and the session network does not
reach api.etsy.com). The look-first run is the first real check.
