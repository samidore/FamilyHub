# Today dashboard and household notifications

## Purpose

`/today/` is the household's read-only overview. It reuses the existing authenticated Google/Firebase household session, `households/{householdId}/state` (Meal Builder) and `households/{householdId}/notebook` (Sami's Notebook). No second task/meal database or public household snapshot is created.

- **Upcoming:** active notebook items due in the next seven local calendar days, sorted by due date.
- **Urgent:** active items whose priority is `urgent` or whose deadline is tomorrow/today/overdue, reusing `notebookDueSoon`.
- **Meal:** current planned dishes including recipe-specific Finish name, whole-meal note, and queued checkout count.
- **Stock:** existing FIFO freshness priority, >=4 stored counted units, and thaw jobs. These are usage signals, not food-safety expiration claims.
- **Privacy:** the Astro HTML contains public recipe/ingredient labels and Firebase web configuration only. Live household operating state is loaded client-side only after verified Google household membership.

The Today page is linked from the existing directory homepage. It is also the `start_url` for the installable web app (`public/manifest.webmanifest`). The service worker handles push only and does **not** cache private data.

## Notifications

Push is optional per **device** and per **signed-in member**; the user must tap `开启通知` while signed into the installed web app. The subscription endpoint and encryption keys are stored at `households/{householdId}/notificationDevices/{uid}/{deviceId}`, with membership-aware Firebase rules granting read/write only to that UID. The private VAPID key and Firebase service account are kept as Cloudflare Worker secrets, never in the static website or repository.

Cloudflare Worker (`workers/push/src/index.mjs`, configured by `workers/push/wrangler.toml`):

1. `POST /notify` (`event: "meal"`): after a meal selection write succeeds, the client sends the member's Firebase ID token to the Worker. The Worker verifies the Google ID token and `members/{uid}` membership, reads `households/{householdId}/state/currentMeal` directly from RTDB (ignoring client-supplied content), and notifies other registered household devices with the dish count.
2. `POST /notify` (`event: "notebook"`): after a notebook write involving an urgent or dated item succeeds, the Worker verifies the token and membership, reads `households/{householdId}/notebook/items` from RTDB, and notifies other registered household devices of newly urgent items or items newly due tomorrow after 7 PM `America/New_York`.
3. `scheduled` Cron Trigger (`0 23 * * *` and `0 0 * * *` UTC, gated on hour 19 in `America/New_York` for DST): at **7 PM America/New_York**, notifies all subscribed devices of active notebook items due tomorrow. The task's existing `dueDate`/recurrence cursor remains authoritative; no garbage-day schedule is hard-coded.

The Worker authenticates to RTDB REST using a Firebase service account secret, writes a server-only `notificationDispatch` ledger with ETag compare-and-swap to suppress duplicate notifications, and deletes subscriptions that return HTTP 404 or 410. No client can read or write `notificationDispatch` under `database.rules.json`. Everything stays within Cloudflare Workers free tier and Firebase Spark; GitHub Pages alone cannot send push after the site is closed.

## Deployment prerequisites (manual authorization required)

1. Generate a VAPID key pair (e.g. `npx web-push generate-vapid-keys --json`) and keep the private key out of Git.
2. Have a Firebase service account JSON for the existing Realtime Database project (never commit it to Git).
3. Authenticate Wrangler (`npx wrangler login`) and deploy the Worker:
   `npx wrangler deploy --config workers/push/wrangler.toml`
4. Set Worker secrets (`--config workers/push/wrangler.toml`):
   - `FIREBASE_SERVICE_ACCOUNT` (full service account JSON)
   - `FIREBASE_DATABASE_URL` (RTDB URL)
   - `WEB_PUSH_PUBLIC_KEY` (VAPID public key)
   - `WEB_PUSH_PRIVATE_KEY` (VAPID private key)
   Override `FAMILYHUB_HOUSEHOLD_ID` or `FAMILYHUB_SITE_URL` in `workers/push/wrangler.toml` only if they differ from the defaults.
5. Configure GitHub Actions repository variables:
   - `PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY` = the **same** VAPID public key
   - `PUBLIC_PUSH_WORKER_URL` = the deployed Worker `https://...workers.dev` URL
   The website's deploy workflow injects both when building the static artifact and deploys `database.rules.json`.
6. Rebuild/redeploy GitHub Pages; install FamilyHub from Safari onto each iPhone Home Screen, open it as an installed web app, sign in, and tap `开启通知` separately on each device. Confirm one phone's meal update reaches the other phone and that next-day reminders arrive once. Verify the push click opens `/today/`.

**Security:** Never add the VAPID private key, Firebase service account, private subscription endpoints, UIDs, Gmail addresses or live household snapshots to Git. Keep `workers/push/.dev.vars*` and `.wrangler/` in `.gitignore`. If remote setup is incomplete, the Today page still works and states that push is not configured.

## Verification

Run the existing `pnpm run verify`, including Firebase rules emulator tests. Exercise two authenticated accounts and an unauthenticated account, a recipe selection change, a next-day recurring item, completion/skip, revocation, and device unsubscribing. Browser-based UI and actual iOS push delivery require end-to-end testing on the deployed site; emulator checks alone cannot establish OS-level notifications.

## Widget decision

An iOS native Home Screen Widget is **not** equivalent to the installed Web App or its notifications. A Scriptable widget would need a separately designed, authenticated read-only summary API; embedding Firebase credentials or a public summary endpoint in widget code is not acceptable. Defer the Widget until the Today page and Web Push are verified in actual household use.
