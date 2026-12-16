# Handoff notes

For whoever picks this project up next, person or agent. Read this first, then
the documents it points to. Keep it current: when a task finishes, update the
work log, the ledger and the next steps.

## Files and sources

| Document | Holds |
|---|---|
| [PLAN.md](PLAN.md) | The product plan, stack, and the numbered build order with status |
| [going-live.md](going-live.md) | Exactly what a live Firebase project needs and the order of work |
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
| Google sign-in and guest list (rules and app deployed live) | Done, on branch `claude/pensive-cerf-2hvcz4` | `ed7c06b` |

Tests at last run (2026-12-16): 47 app unit, 61 security rule, 36 server
function, all passing, plus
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
| Live guest list | `allowedEmails/`: the owner's main address only. Add or remove entries in the Firestore console (id = address in lower case, field `note`) |
| Owner's live account | Created in the console as email/password; address not yet confirmed on 2026-12-16 (confirm via the app's link, or sign in with Google using the same address) |

## Next steps

0. **Finish Google sign-in and the second login.** The owner switches Google
   on (Firebase console, Authentication, Sign-in method). The owner's second
   address must join their business, not start one: after it has signed in
   once, add `businesses/{b}/members/{uid}` with role `owner` (Admin SDK or
   console; the `onMemberWritten` function writes the mirror). Do not put the
   second address on the guest list. Team invitations would replace this.
1. **First checks on the live app**, done by the owner in a browser (a
   session cannot open `web.app`): sign in, set up the business, add a product,
   record a sale and see it reach Money, upload a file in Brand & Media.
   One account existed in Authentication at deploy time. None of the live
   functions had run on real data yet, and no upload had been tried.
2. **First real Luna conversation**: compare answers with the screens and the
   cost with the estimate in Settings and the Anthropic Console.
3. Go-live merged into main on 2026-12-16. The Google sign-in work is on the
   session branch until the owner says to merge.
4. Housekeeping: the owner should set a budget alert in Google Cloud Billing
   and a monthly spend limit at Anthropic if not done; upgrade
   `firebase-functions` from 6.x (breaking changes, plan it separately);
   consider keyless Claude API access from Google Cloud instead of a stored key.
5. Then, in the owner's order of preference: Square connector (build step 4),
   Etsy (7), Meta (8), phone and Windows apps (10).

Smaller gaps, none blocking: media on social posts, Luna looking up clients,
profit per product, image thumbnails, team invitations, App Check, backups.
