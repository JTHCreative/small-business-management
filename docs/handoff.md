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
  a code. A link from an earlier session is dead; start again.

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

Tests at last run: 44 app unit, 55 security rule, 36 server function, plus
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

## Next steps

1. **Go live**, following [going-live.md](going-live.md). Where it stopped: the
   owner had been sent a Firebase sign-in link and had not yet signed in. No
   project exists. Still to decide with the owner: a new project or an
   existing one, and its name and id. Decided: the **Blaze plan** (the owner
   considered the free plan and chose Blaze so Luna, file uploads and the server
   bookkeeping work as built), with a budget alert at about $5, Firestore in
   `nam5` and the storage bucket in `us-central1`. The owner upgrades the
   project to Blaze themselves; it needs their payment card.
2. **First real Luna conversation**, once the key is set: compare answers with
   the screens and the cost with the estimate in Settings.
3. Then, in the owner's order of preference: Square connector (build step 4),
   Etsy (7), Meta (8), phone and Windows apps (10).

Smaller gaps, none blocking: media on social posts, Luna looking up clients,
profit per product, image thumbnails, team invitations, App Check, backups.
