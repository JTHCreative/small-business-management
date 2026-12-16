# Going live

Status: done on 2026-12-16 for `small-business-manager-e879e`. See the
ledger and lessons in [handoff.md](handoff.md) for what differed from the plan
below (secret set in the browser, a Storage permission, a dependency fix).

Everything in this repository runs on local emulators until these steps are
done. They take the app to a real Firebase project.

## What a live project needs

| Piece | Why | Who |
|---|---|---|
| A Firebase project | Somewhere real for the data, files and sign-ins to live | Owner creates it, or approves its creation |
| The Blaze (pay-as-you-go) plan | Cloud Functions and file storage are not available on the free plan | Owner, in the Firebase console: it needs a payment card |
| A budget alert | So a surprise bill cannot happen quietly | Owner, in Google Cloud Billing |
| Email/password sign-in turned on | How people log in | Console, Authentication |
| A Firestore database and a storage bucket, with a region | Where data is kept. The region cannot be changed later | Console |
| A web app registered in the project | Gives the app its connection settings | Can be scripted |
| `ANTHROPIC_API_KEY` secret | Lets the assistant talk to Claude | Owner types it into a prompt; it is never put in the repo or the chat |

## Order of work

1. Create or choose the project, upgrade it to Blaze, set a budget alert.
2. Turn on Authentication (email/password), create the Firestore database and
   the storage bucket.
3. Point this repo at the project: `firebase use --add` with the alias `live`.
   `demo-sbm` stays the default so local work and tests never touch live data.
4. Register a web app and put its settings in `apps/web/.env.production`
   (see `apps/web/.env.example`). These values identify the project; they are
   not secrets.
5. Set the assistant's key: `firebase functions:secrets:set ANTHROPIC_API_KEY --project live`,
   or create the secret by hand in Google Cloud Secret Manager.
6. Deploy, rules and indexes first:
   `firebase deploy --only firestore,storage --project live`, then
   `--only functions`, then `--only hosting`.
7. Create the first sign-in in the console (Authentication, Add user). There is
   no public sign-up page, on purpose: see below.
8. Sign in to the app. A new account with no business is offered "Set up your
   business" and becomes its owner.

## Why there is no public sign-up

(Since 2026-12-16: Google sign-in is on the sign-in page, and a guest list
decides who may set up a business. See "Guest list" in
[data-model.md](data-model.md). The reasoning below still holds.)

Anyone who can create an account can create a business, and each business can
ask the assistant up to its monthly limit, which is charged to the owner's
Anthropic account. Until billing and plans exist, accounts are created by hand
in the console. Adding team members from inside the app is not built yet; an
owner adds a `members` record for them, or it is done from the console.

## After the first deploy, check

- Sign in, set up the business, add a product, record a sale, and see it reach
  Money within a few seconds. That proves rules, functions and the app agree.
- Ask the assistant one question and compare the answer with the screens.
  Then look at Settings for the recorded usage and at the Anthropic Console for
  the real charge.
- Upload a file in Brand & Media and open it again.
- In the Firebase console, confirm every index finished building. The emulator
  does not enforce indexes, so a missing one only shows up here, as a query
  that fails with a link to create it.

## Not yet in place

- **App Check** (proof that requests come from the real app) is not set up.
- **Backups** of Firestore are not scheduled.
- **A content security policy** is not set; the standard hardening headers are.
- **Custom domain**: the app is served from the project's `web.app` address
  until a domain is connected in Hosting.
- **Team invitations**, described above.
