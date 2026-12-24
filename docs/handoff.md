# Handoff notes

For whoever picks this project up next, person or agent. Read this first, then
the documents it points to. Keep it current: when a task finishes, update the
work log, the ledger and the next steps.

## Files and sources

| Document | Holds |
|---|---|
| [PLAN.md](PLAN.md) | The product plan, stack, and the numbered build order with status |
| [going-live.md](going-live.md) | Exactly what a live Firebase project needs and the order of work |
| [connectors.md](connectors.md) | Square connector: what it imports, settings, secrets, Square app setup, tests |
| [data-model.md](data-model.md) | Collections, roles, how the books are kept, indexes, known limits, how to run things |
| [assistant.md](assistant.md) | How Luna works, her key, cost controls, model settings |
| [design-system.md](design-system.md) | Tokens, themes, the three font choices |
| [prompts/firestore-agent-prompt.md](prompts/firestore-agent-prompt.md) | The original data-layer brief (historical) |
| `apps/web/README.md` | App folder layout, how to add a dashboard widget |

Repository: `jthcreative/small-business-management` (public). The owner's
business is j+k adventures (ourjkadventures.com), enamel pins and pin boards.

## Rules to keep honouring

- **Explain with easy analogies and give background for unfamiliar terms.** The
  owner is not a developer.
- **Plan first, then wait for approval** on anything new and sizeable.
- **Work on the session's `claude/...` branch; merge to `main` only when the
  owner says so.** They have approved each merge one at a time. No pull
  requests unless asked.
- **Never deploy, create cloud resources, or spend money without saying so
  first.** Everything so far has run on local emulators only.
- **No secrets in the repo or the chat.** API keys go in Secret Manager or an
  untracked `functions/.secret.local`.
- **Report honestly:** say what was tested, what was not, and what failed.
  Every feature so far was driven in a real browser before being called done.
- **Sample data uses obviously fake names and `@example.com` addresses.**
- Commit messages end with the session's attribution lines and name no model.

## Lessons

- **Start local servers per task and stop them after.** `npm run dev` runs the
  emulators plus seed; `npm run web` runs the app at 127.0.0.1:5173. The seed
  adds to existing data, so restart the emulators for a clean slate.
- **The emulators do not enforce Firestore indexes.** A missing index only
  shows on a real project.
- **Rules cannot loop or count.** Hence the permanent primary owner
  (`businesses/{b}.ownerUid`) and the dashboard-layout shape being checked in
  the app.
- **Function tests share an emulator with live triggers.** Test data must add
  up the way the bookkeeping functions would compute it, or tests race them.
- **Optional date and amount fields must be removed with `deleteField()`**, not
  blanked; the rules accept only real values.
- **The Firebase web SDK appends `[status]` to callable error messages**;
  strip it before showing people.
- **Luna has never been run against the real Claude API.** Only stand-ins.
- **Cloud sessions have a network allowlist.** `auth.firebase.tools` and
  `accounts.google.com` were added to the "Justin Claude" environment so
  Firebase sign-in works. A deployed site's own address would need adding to
  check it from a session.
- **Firebase sign-in from a session** uses the Firebase MCP `firebase_login`
  tool: it returns a link and a session id, the owner signs in and pastes back
  a code. A link from an earlier session is dead; start again. Calling
  `firebase_login` again, even to check status, starts a new link and kills
  the old one. Once signed in, the `firebase` CLI shares the same login.
- **Deploying to live:** always pass `--project live`; never `firebase use live`
  (that would point tests and emulators at real data). Use `--non-interactive`
  and read the output: it skips yes/no questions instead of answering them.
- **A `--dry-run` deploy of functions is not read-only**: it switches on the
  Google APIs functions need (free). Say so before running one.
- **Storage rules that read Firestore need a permission** the non-interactive
  deploy skips: `roles/firebaserules.firestoreServiceAgent` for the Storage
  service agent. Granted on the live project on 2026-12-16.
- **First 2nd-gen deploy on a new project:** Firestore triggers fail with an
  Eventarc "Permission denied" for a few minutes; retry, change nothing.
- **Cloud Build installs `functions/package.json` from npm.** List only real npm
  packages there; in-repo packages (`@sbm/schema`) are bundled by esbuild and
  must not be listed. Rehearse by installing the package in an empty folder.
- **Square sandbox from a session:** the credential for
  `connect.squareupsandbox.com` is saved on the "Justin Claude" environment
  (request_credential); code sends `Authorization: Bearer proxy-injected` and
  the proxy swaps in the real token. Node's fetch needs `NODE_USE_ENV_PROXY=1`.
  The sandbox holds sample data made on 2026-12-17 (items named "Sandbox …").
- **Square merges customer profiles**: asking for an old id returns the merged
  profile under the old id's key. Link and count by the returned profile's id.
- **To re-read a year of Square orders** (after a mapping change): delete
  `ordersCursor` from `businesses/{b}/tokens/square` and add a `syncRequests`
  document; hand-set fields are kept.
- **Merges to `main` deploy automatically** (since 2026-12-18): rules, storage
  rules and hosting, after the checks pass. Functions are still deployed by
  hand. See "Automatic deploys" in [going-live.md](going-live.md).
- **Two sessions deploying the same site overwrite each other.** A deploy
  ships whatever its own checkout holds: on 2026-12-18 one session deployed
  main while another session's live work was only on its branch, and the
  live app lost those screens until the two were merged and redeployed.
  Merge into main before deploying, and deploy only from up-to-date main.
- **Test against the real platform before going live.** The pretend-Square
  tests passed while refunds and fees were wrong; only the sandbox showed it.
- **Functions settings live in `functions/.env`** (committed, not secret).
  Without it the emulator stops to ask for each setting and tests hang.
- **Google sign-in cannot be tried from a session**: the popup needs
  `apis.google.com`, which the network allowlist blocks. Everything after the
  popup is tested with emulator-made Google accounts (`accounts:signInWithIdp`
  with an unsigned token).
- **The owner sets secrets in Secret Manager in the browser**
  (console.cloud.google.com/security/secret-manager), since they cannot type
  into the session's terminal. Check a secret exists by listing versions;
  never read its value.

## Work log

| Step | Status | Commit |
|---|---|---|
| Plan, design tokens, Firestore brief | Done, on main | `eb6fcd7` |
| Data layer: schema, rules, indexes, seed, rule tests | Done, on main | `478d04e` |
| Luna avatar | Done, on main | `ecbde11` |
| App shell: sign-in, navigation, themes, customizable Home | Done, on main | `3d85437` |
| Orders and Inventory | Done, on main | `85edb03` |
| Money and server bookkeeping | Done, on main | `d57e5dd` |
| Luna (own server, Messages API) | Done, on main | `9908829` |
| Modern design, three font choices | Done, on main | `3dabbdd` |
| Clients, Partners, Social, Brand & Media, Legal | Done, on main | `d001221` |
| Prepare for a live project | Done, on main | `ba7834d` |
| Go live: rules, indexes, functions, hosting deployed | Done, on main | `d7d7089`, `982ff70` |
| Google sign-in and guest list (rules and app deployed live; Google sign-in confirmed working live by the owner) | Done, on main | `ed7c06b` |
| Square connector, phase 1 (server, Connections page, tests, sandbox run) | Live; real shop connected 2026-12-17, first sync OK (45 products, 56 variants, 36 stock counts, 38 orders, $678.34 income). On main | `c17593d`…`f153750` |
| Order page table spacing fix | Live | `c19b3c6` |
| Square clients from payments; Client column and picker in Orders; new-client page; status menu on every order; hand-set fields survive syncs | Live 2026-12-17 (rules, functions, hosting). A full re-read linked 7 of 38 Square sales to 3 named clients. | `8aac330`…`e6e36b2` |
| Etsy connector (server, look-first mode, Connections card, tests) | Live; shop OurJKAdventures connected; importing since 2026-12-17 with rule "paid other, no shipment". Webhook live and verified 2026-12-18: a test `order.shipped` from Etsy (sent through Svix) was accepted (HTTP 200, signature matched) and started a successful sync 9 s later. 3-hourly checks running. | `eb28a8d`…`30fbf51` |
| First Etsy import | 37 orders: 26 in-person copies auto-merged into Square sales (5.5-13 s apart; 1 matched without Square's $7 shipping), 11 online sales counted. Money: income $1,006.82 (Square $678.34, Etsy $328.48), Etsy fees $12.61. No suggestions waiting | n/a |
| Sync summary counts a merged Square profile once | Live (went out with the Etsy deploy) | `758ecc7` |
| Merging the same sale recorded twice (auto for strong matches, suggestions, by hand, unmerge); Etsy in-person copies imported and merged | Live 2026-12-17 (rules, functions, hosting) | `bfec793` and after |
| Storybook look (from the VendorsMap-style mockups): Garamond titles with Inter text as the default font, warm cocoa dark mode, lowercase interface, pill menu across the top, live headlines on Home, Orders, Inventory and Money | Live (rules and hosting deployed 2026-12-18); on main | `dc98c33` |
| Both lines of work combined (merge of main into the session branch) | 2026-12-18: the storybook deploy at 05:57 UTC came from main, which lacked the Square/Etsy/merge screens and order-field rule checks; the combined build was redeployed from main (`b890ec1`) at 06:17 UTC: rules and indexes (15, all ready) at 06:13, app at 06:17. Order headlines no longer count merged copies (new index: orders status + mergedInto) | `b890ec1` |
| Windows program (Tauri, `apps/desktop`): window around the live site, Google sign-in through the browser (`/desktop-sign-in`), outside links open in the browser; GitHub Actions "Windows app" builds the .msi and setup .exe | Built 2026-12-19 (run 50445136816); merged to main `22904ce` and the web half (sign-in page, link handling) deployed to hosting the same day. Not yet tried on a real Windows PC | see `apps/desktop/README.md` |
| Android app (Capacitor, `apps/android`): window around the live site, Google sign-in through the phone's account picker, back button, saving files, offline page; GitHub Actions "Android app" builds the APK and uses it on an emulator | Built 2026-12-23 on the session branch. Needs the merge to main (the web half), the signing key and the Firebase Android app before Google sign-in works. Not yet tried on a real phone | see `apps/android/README.md` |
| Money > Planning: monthly and yearly goals, and the full cost, break-even and suggested price per product (pins, pin boards, stickers, live from Inventory), from pin orders, packing and postage groups (set amounts, or averaged from expenses), running costs, fees and Inventory prices. Read-only: changes no prices. | Merged to main |  |
| Money > Expenses: type over what each pin costs to make or send (`madeCost`, `packingCost` on the product; Planning uses them too), with ticking, dragging, shift- and ctrl-click for many at once | On the session branch, not merged |  |

Tests at last run (2026-12-17): 52 app unit, 67 security rule, 77 server
function (20 Square, 15 Etsy, 6 matching), all passing, plus a 23-step
browser run of merging, plus a sync against Square's
sandbox, plus a 27-step browser run of the order controls, plus
browser walkthroughs per feature (scripts were kept in a session scratch
folder and are gone; the checks they made are described in each commit).

## Ledger

| Thing | Value |
|---|---|
| Emulator project id | `demo-sbm` (never a real project) |
| Sample sign-ins | `olive.owner@`, `sid.staff@`, `vera.viewer@`, `tao.owner@example.com`, password `local-emulator-only` |
| Sample businesses | `biz-pin-shop`, `biz-tea-cart` |
| Luna model | `claude-opus-5-5`, effort `low`, fallbacks on |
| Luna default limit | 300 questions per business per month |
| Functions | `onOrderWritten`, `onTransactionWritten`, `onMemberWritten`, `onBusinessWritten`, `askAssistant` |
| Function secret | `ANTHROPIC_API_KEY` |
| Cloud environment | "Justin Claude" (personal) |
| Live project | `small-business-manager-e879e` (alias `live` in `.firebaserc`; default stays `demo-sbm`), Blaze plan |
| Live app | https://small-business-manager-e879e.web.app |
| Live web settings | `apps/web/.env.production`, untracked; rebuild it from the console's web app config or `firebase apps:sdkconfig web --project live` |
| Regions | Firestore `nam5` (US multi-region); functions and Storage `us-central1` |
| Storage bucket | `small-business-manager-e879e.firebasestorage.app` |
| Anthropic key | In Secret Manager as `ANTHROPIC_API_KEY`, version 1. The Anthropic key itself was set to expire about 2027-12-16 (owner's choice in the Anthropic Console; confirm there) |
| Key renewal | New key at Anthropic, add it as a new version of the same secret, then redeploy functions (`--only functions --project live`) |
| Code-copy cleanup | Artifact Registry `gcf-artifacts`, us-central1: images older than 1 day deleted |
| Extra IAM grant | Storage service agent: `roles/firebaserules.firestoreServiceAgent` |
| Square app | "j+k adventures app" in the Square Developer Dashboard, production application id in `functions/.env.small-business-manager-e879e`; redirect and webhook URLs under `https://small-business-manager-e879e.web.app/api/square/` |
| Square secrets | `SQUARE_APPLICATION_SECRET`, `SQUARE_WEBHOOK_SIGNATURE_KEY` (owner set them), `CONNECTOR_TOKEN_KEY` (generated into Secret Manager, never shown) |
| Live guest list | `allowedEmails/`: the owner's main address only. Add or remove entries in the Firestore console (id = address in lower case, field `note`) |
| Live business | `j-k-adventures-uurdfe` "J+K Adventures", created 2026-12-16 |
| Live owners | Primary: the owner's main Gmail (uid `hMGvlm…`). Second owner: `ourjkadventures@gmail.com` (uid `k9f56V…`), member record written by Admin API with `createdBy: system:admin` |
| Sign-in methods | Both accounts sign in with Google. The main account's password sign-in was replaced by Google when it first used Google (unconfirmed password accounts are taken over); "Forgot your password?" restores a password |

## Next steps

0. **Owner checks the combined live app** (deployed from main `b890ec1` on
   2026-12-18): the storybook look together with the client picker, status
   menu, new-client page, Etsy card (under "more", Connections) and merge
   screens. Profiles that saved "Modern" keep it; switch in Settings. A fresh
   session must rebuild `apps/web/.env.production` before any hosting deploy
   (see Ledger), or the build has no project settings.
1. **First checks on the live app**, done by the owner in a browser (a
   session cannot open `web.app`): sign in, set up the business, add a product,
   record a sale and see it reach Money, upload a file in Brand & Media.
   Done so far: sign-in with Google, business set up, and `onMemberWritten`
   ran live (mirror written in seconds). Not yet: a sale reaching Money, a
   file upload, Luna.
2. **First real Luna conversation**: compare answers with the screens and the
   cost with the estimate in Settings and the Anthropic Console.
3. Go-live and the Google sign-in work were merged into main on 2026-12-16.
4. Housekeeping: the owner should set a budget alert in Google Cloud Billing
   and a monthly spend limit at Anthropic if not done; upgrade
   `firebase-functions` from 6.x (breaking changes, plan it separately);
   consider keyless Claude API access from Google Cloud instead of a stored key.
5. **Square follow-ups.** The owner compares a year's sales and a few stock
   counts with Square. Clients now come from payments (named profiles only;
   3 of 17 in the live account had names on 2026-12-17). This account's card fees are cancelled by an equal
   ADJUSTMENT fee line, so $0 fees are correct. Check whether a refund keeps a
   fee (connectors.md, Not yet).
6. **Merge the session branch into main** when the owner says so (Square
   clients and order controls, Etsy, merging are all live but only on the
   branch).
7. Then Meta (8), and the iPhone app (10).

Smaller gaps, none blocking: media on social posts, Luna looking up clients,
profit per product, image thumbnails, team invitations, App Check, backups.
