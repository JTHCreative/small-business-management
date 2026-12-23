# Outpost

*Outpost by j+k adventures: small business hub.*

One place to run a small business: orders, inventory, money, clients, partners,
social planning, brand assets and legal documents, with connectors to the
platforms the business already uses (Square, Etsy, Meta) and a built-in chat
assistant.

The first business on the platform is j+k adventures, whose assistant is Luna.

**Status:** data layer and app shell built: sign-in, navigation, light and dark themes, and a customizable Home
dashboard, plus working Orders, Inventory, Money, Clients, Partners, Social, Brand & Media and Legal screens, all on
sample data, with server functions that keep
the books and an assistant (Luna) that answers questions about the business. Only Connections is still a placeholder.
Local work runs on the emulators. Merges to `main` deploy to the live project automatically: see docs/going-live.md.

## Where to start

| Document | What it is |
|---|---|
| [docs/PLAN.md](docs/PLAN.md) | Product plan: stack, user experience, data design, connectors, assistant, build order |
| [docs/design-system.md](docs/design-system.md) | Design tokens, light and dark themes, and the font choices |
| [docs/going-live.md](docs/going-live.md) | Taking the app from the emulators to a real Firebase project |
| [docs/assistant.md](docs/assistant.md) | How the assistant works, how to give it an API key, and its cost controls |
| [docs/data-model.md](docs/data-model.md) | Collections, roles, indexes and how to run the emulators and tests |
| [docs/prompts/firestore-agent-prompt.md](docs/prompts/firestore-agent-prompt.md) | Ready-to-paste prompt for agents that set up Firestore, rules, indexes and emulators |

## Layout

```
apps/web/     React + TypeScript app (shown inside the Windows and Android apps)
apps/desktop/ Windows program (Tauri) around the live app; see its README
apps/android/ Android app (Capacitor) around the live app; see its README
apps/setup/   Outpost's own Windows setup program (install, update, uninstall)
functions/    Cloud Functions: bookkeeping and the assistant; connectors later
firebase/     Firestore and Storage rules, indexes, rule tests, seed data
packages/     Shared code; packages/schema defines every document shape
design/       Design tokens shared by every screen
docs/         Plan, design system, agent prompts
```

## Quick start

```bash
npm install
npm run dev    # emulators + sample data, emulator UI at http://127.0.0.1:4000
npm run web    # in a second terminal: the app at http://127.0.0.1:5173
npm test       # security rule tests
npm run test:functions   # server bookkeeping tests
npm test -w @sbm/web   # app unit tests
```

## Ground rules

- No secrets in this repository. API keys and platform tokens live in Google
  Secret Manager; local values go in an untracked `.env`.
- Every Firestore rule change ships with a rule test.
