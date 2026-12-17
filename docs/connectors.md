# Connectors

How the app brings in data from other platforms. Square is built (phase 1,
read-only). Etsy and Meta are not started.

## Square

### What it does

| From Square | Becomes | Notes |
|---|---|---|
| Locations (active) | `locations/square_<id>` | |
| Items | `products/square_<id>` | Items gone from Square are archived, never deleted |
| Variations | `variants/square_<id>` | No SKU in Square: `SQ-<last 8 of id>` |
| Stock counts (in stock) | `stockLevels/square_<variation>_square_<location>` | Fractions rounded down. A reorder point set in the app survives syncs |
| Customers on orders | `customers/square_<id>` | Only customers that appear on imported orders |
| Orders | `orders/square_<id>` and `lines/square_<uid>` | Drafts skipped. Card fees from each tender become the order's `fees` |

Order status: CANCELED → cancelled; returns that bring the net total to zero →
refunded; COMPLETED → completed; OPEN with a payment → paid; otherwise open.
The total is Square's net total after returns. Money then follows by itself:
the ledger functions book income and fees for paid, shipped and completed
orders, on the business's local day.

Square's own stock counts are the truth for Square variants; Square sales do
not write stock movements here.

The first sync reaches back 365 days for orders. Later syncs fetch orders
updated since the last one, minus 3 days, because Square fills in card fees a
little after the sale.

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

`functions/tests/square.test.ts` drives the real code against a pretend
Square and the Firestore emulator (with the ledger functions running): the
connect steps, one-time links, one account per business, mapping, paging,
idempotent re-runs, refunds leaving Money, archived items, pruned lines,
expired passes, refreshing, the run lease, webhook signatures, revocation and
disconnecting. Not tested here: Square's real servers (the session network
does not reach them).

### Not yet

- Write-back (stock to Square), phase 2, each change confirmed by a person.
- Square payouts as `payout` transactions.
- Removing imported data on disconnect.
