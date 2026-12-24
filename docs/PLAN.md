# Product plan

## Goal

A small business owner juggles Square, Etsy, Meta, spreadsheets, a file drive
and an inbox. This app puts the day-to-day view of all of it in one place, on
web, Windows, Android and iOS, and adds an assistant that can answer questions
about the business.

## Stack

| Layer | Choice |
|---|---|
| App | React + TypeScript, one codebase |
| Web | Firebase Hosting |
| Android | Same app wrapped with Capacitor (`apps/android`): the window loads the live site; Google sign-in uses the phone's account picker |
| iOS | Same app wrapped with Capacitor (not started) |
| Windows | Same app wrapped with Tauri (`apps/desktop`): the window loads the live site; Google sign-in goes through the browser |
| Database | Firestore |
| Files | Firebase Storage |
| Sign-in | Firebase Authentication |
| Server work | Cloud Functions (2nd gen, TypeScript) |
| Secrets | Google Secret Manager |
| Assistant | Claude API, model `claude-opus-5-5` |

Building the iOS app requires a Mac or a cloud build service.

## User experience

Sidebar on desktop and tablet; bottom tab bar on phones with Home, Orders,
Inventory, Money and More. The assistant button is on every screen.

| Section | Contents |
|---|---|
| **Home** | Customizable dashboard (see below) |
| **Orders** | One inbox for all channels; status, fulfilment, refunds |
| **Inventory** | Products, variants, stock per location, reorder alerts |
| **Money** | Income, expenses, platform fees, profit per product, price planning, exports |
| **Clients** | Customers, purchase history, notes, wholesale contacts |
| **Partners** | Sponsorships and partnerships, deliverables, key dates |
| **Social** | Content calendar, drafts, scheduled posts, performance |
| **Brand & Media** | Logos, photos, colours, fonts, templates |
| **Legal** | Contracts, licences, permits, renewal reminders |
| **Connections** | Link and unlink platforms, sync status and errors |
| **Settings** | Business profile, team and roles, theme, assistant |

### Home dashboard

A grid of widgets the user arranges.

- **Widgets (v1):** orders to ship, low stock, cash snapshot, sales by channel,
  upcoming posts, partner deadlines, legal renewals, assistant daily note,
  quick actions.
- **Edit mode:** an "Edit dashboard" button unlocks drag, resize, add, remove.
  Outside edit mode the layout is locked so nothing moves by accident.
- **Responsive:** 12 columns on desktop, 6 on tablet, 1 on phone. On phones
  widgets stack and are reordered, not resized.
- **Saved per user per business** so the layout follows the person across
  devices and two team members can differ.
- **Default layout** for new users, and "Reset to default".
- Each widget is a self-contained component registered in a widget registry
  (id, title, default size, minimum size, required role), so new widgets are
  added without touching the dashboard itself.

### Look and feel

A modern, dense look in light and dark modes, built on the j+k adventures
colours, with a choice of fonts per person. See
[design-system.md](design-system.md).

## Data design

Multi-tenant: everything a business owns lives under
`businesses/{businessId}/...`. Roles are `owner`, `staff` and `viewer`.
Details are specified in
[prompts/firestore-agent-prompt.md](prompts/firestore-agent-prompt.md).

## Connectors

A Cloud Function per platform pulls data and files it in Firestore in a common
shape, so an Etsy order and a Square order look alike in the Orders inbox.
Platform tokens are held server-side only.

| Platform | Data | Update method | Prerequisite |
|---|---|---|---|
| Square | Catalogue, inventory, orders, payments | Webhooks plus nightly reconcile | Square developer app |
| Etsy | Listings, receipts (orders), fees | Scheduled polling | Etsy app approval |
| Meta | Instagram / Facebook publishing and insights | Scheduled polling | Meta app review |

- **Phase 1:** read-only import.
- **Phase 2:** write-back (stock updates, post publishing), each behind an
  explicit confirmation.
- Each synced field has one source of truth; the app does not edit a field a
  platform owns until write-back for it exists.

## Assistant (Luna for j+k adventures)

- Persona is per business: name, avatar and tone are settings. j+k adventures
  uses Luna with her Aussie sticker avatar
  ([`design/assets/luna.svg`](../design/assets/luna.svg)).
- Runs in the business's own Cloud Functions on the Claude Messages API, with
  chat history in Firestore under the app's security rules. (The original plan
  named Claude Managed Agents; the owner chose their own server at build time
  because Luna only looks things up and needs no hosted workspace.) See
  [assistant.md](assistant.md).
- Tools are narrow, read-only lookups scoped server-side to the caller's
  business: sales summary, top products, stock levels, expenses by category,
  cash flow, upcoming deadlines.
- The browser never calls Claude directly and never holds an API key.
- Anything that would change data is proposed to the user and needs a tap to
  confirm. Luna explains figures; she does not give tax or legal advice.

## Build order

1. Foundation: data layer, sign-in, business and roles (done; live Firebase project still to be created)
2. Design system and app shell (navigation, themes, Home grid) (done)
3. Inventory and Orders (done)
4. Square connector (built: read-only import, tested against a pretend Square; not yet connected to a real Square account). See [connectors.md](connectors.md)
5. Money (done, except profit per product, which needs the cost of each item recorded at the time of sale)
6. Luna (done, running in the business's own Cloud Functions; untested against the real Claude API until a key is added)
7. Etsy connector
8. Social planner (done) and Meta connector (waiting on a Meta developer app)
9. Clients, Partners, Legal, Brand & Media (done)
10. Android, iOS and Windows packaging (Windows program and Android app built; iOS next)

## Open items

- Firebase project to be created or nominated.
