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

## Automatic deploys

Every merge to `main` deploys the live app through GitHub Actions
(`.github/workflows/deploy.yml`):

1. **Check:** the typecheck, the web unit tests and the database rule tests run.
   If any fail, nothing is deployed.
2. **Deploy:** the app is built with the live project's settings, then the
   Firestore rules and indexes, the Storage rules and the website are deployed.
   After that, the server functions (the Square and Etsy syncs, the ledger and
   the assistant) are deployed as a step of their own, so a problem with them
   never holds back the rules or the website. The assistant's secret key stays
   in Google Cloud and is never given to GitHub.

You can still deploy the functions by hand with
`firebase deploy --only functions --project live`.

A run can also be started by hand: GitHub, **Actions**, **Deploy to live**,
**Run workflow**. Each run's result shows as a tick or cross beside the commit,
and GitHub emails the person who merged if it fails.

### One-time setup: the deploy account

GitHub deploys as a Google **service account**, a robot account whose key is
kept as a GitHub secret. Set it up once, in the browser:

**In Google Cloud** (signed in as the project owner):

1. Open
   [Service accounts for the live project](https://console.cloud.google.com/iam-admin/serviceaccounts?project=small-business-manager-e879e)
   and click **Create service account**.
2. Name it `github-deploy` and click **Create and continue**.
3. Give it these roles (type each name into the role box), then click
   **Continue** and **Done**:
   - **Firebase Admin**: deploy the website and the database and storage rules
   - **Service Usage Consumer**: check the needed Google services are on
   - **Cloud Run Viewer** and **Cloud Functions Viewer**: the website sends
     `/api/...` addresses to the functions, and the deploy checks they exist
   - **API Keys Viewer**: read the web app's settings
   - To deploy the server functions too: **Cloud Functions Admin**,
     **Service Account User**, **Secret Manager Admin** (the functions are
     given access to their secrets as they deploy) and **Cloud Scheduler
     Admin** (the nightly Square sync and the Etsy check run on schedules). If
     a run that deploys functions fails with "Permission denied", the error
     names the one still missing.
   - The **Cloud Billing API** must also be switched on for the project (the
     deploy checks the project is on the Blaze plan before deploying functions).
     Enable it once from the project's API library.
4. Click the new account, open the **Keys** tab, choose **Add key**, **Create
   new key**, **JSON**, **Create**. A small file downloads. It is a password
   for the account: do not email it or put it in the repository.

**In GitHub:**

5. Open the repository's
   [Actions secrets](https://github.com/JTHCreative/small-business-management/settings/secrets/actions)
   and click **New repository secret**.
6. Name: `FIREBASE_SERVICE_ACCOUNT_LIVE`. Secret: open the downloaded file in a
   text editor and paste **all** of it. Click **Add secret**.
7. Delete the downloaded file. GitHub keeps the only copy it needs, and nobody
   can read the secret back, only replace it.

To stop automatic deploys, delete the secret (runs then fail at the sign-in
step) or disable the workflow under **Actions**. To revoke access entirely,
delete the key or the `github-deploy` account in Google Cloud.

If a run fails with "Permission denied", the account is missing a role: the
error names the permission, and the role that holds it can be added on the
[IAM page](https://console.cloud.google.com/iam-admin/iam?project=small-business-manager-e879e).
