# Small Business Management

One place to run a small business: orders, inventory, money, clients, partners,
social planning, brand assets and legal documents, with connectors to the
platforms the business already uses (Square, Etsy, Meta) and a built-in chat
assistant.

The first business on the platform is j+k adventures, whose assistant is Luna.

**Status:** planning complete, no application code yet.

## Where to start

| Document | What it is |
|---|---|
| [docs/PLAN.md](docs/PLAN.md) | Product plan: stack, user experience, data design, connectors, assistant, build order |
| [docs/design-system.md](docs/design-system.md) | j+k adventures design tokens, light theme and proposed dark theme |
| [docs/prompts/firestore-agent-prompt.md](docs/prompts/firestore-agent-prompt.md) | Ready-to-paste prompt for agents that set up Firestore, rules, indexes and emulators |

## Layout

```
apps/web/     React + TypeScript app (also wrapped by Capacitor and Tauri)
functions/    Cloud Functions: connectors, aggregates, assistant tools
firebase/     Firestore and Storage rules, indexes, rule tests, seed data
design/       Design tokens shared by every screen
docs/         Plan, design system, agent prompts
```

## Ground rules

- No secrets in this repository. API keys and platform tokens live in Google
  Secret Manager; local values go in an untracked `.env`.
- Every Firestore rule change ships with a rule test.
