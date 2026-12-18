# Phase 2B: controlled cloud ledger

Devices are never activated automatically. Each browser defaults to local mode. Use the current joining procedure below for an existing cloud ledger; the original Phase 2B certification procedure is retained later as historical documentation.

## Architecture and operations

`cloud/repository.mjs` centralizes authenticated publishable-client RPC access. `ledger-model.mjs` reconstructs the existing runtime and translates business mutations, reusing the shared backup validator, finance utilities and recurring-payment logic. No startup seeds or legacy migrations run against cloud rows. Transaction/item IDs remain stable through queued retries. New item IDs are generated once when intent is persisted.

`20260923000200_cloud_ledger_rpc.sql` adds owner-scoped `ledger_read()` and `ledger_apply(operation_id, expected_revision, changes)`, plus `ledger_operations` receipts. This is idempotency metadata in the existing Supabase database, not another synchronization database. Receipts contain owner, operation ID, payload digest and result revision, not a second ledger. All APIs are security-invoker with RLS; anonymous execution is revoked.

One logical save runs in one Postgres transaction, including the parent, all changed items and an explicitly requested variable estimate. A per-owner advisory lock serializes RPC writes. A ledger-wide revision rejects stale saves (including edits to otherwise unrelated records); this intentionally favors visible conflicts over silent merging. Invalid child rows roll back the parent. Payment-driven fixed-bill changes are rejected server-side, and variable estimates must equal the associated actual payment minus the one-time portion. Standalone fixed-bill edits remain supported.

`ledger_read()` uses a stable statement snapshot. Its revision includes server audit timestamps. Same-operation retries return the original receipt before revision comparison; a different payload with that operation ID is rejected. The app never makes independent parent/child REST writes. Do not introduce direct REST business writes that bypass this concurrency contract.

## Device storage, offline behavior and privacy

`50a-data-mode` binds cloud mode to one owner. `50a-cloud:<owner>` stores the last confirmed snapshot, projected local draft, durable ordered operation queue and recovery reference as one localStorage value. This is a cache and pending intent, not an independently merging ledger. The old `fiftyA-ledger-v1` value and its IndexedDB evidence are left untouched.

A browser Web Lock coordinates tabs only within one browser profile. Independent phones never share it. Foreground pages queue for the lock and automatically reacquire it; background/pagehide releases it after any in-flight operation finishes. A resumed page adopts the latest owner cache before synchronization. A stale local page cannot overwrite another tab's queue. Unsupported Web Locks remain a write-safety limitation; do not bypass the lock.

Cloud mode synchronizes on authenticated startup, focus, pageshow/BFCache resume, visibility return, connectivity return, local saves and dialog close. Visible pages also poll every 60 seconds; hidden pages do not poll the backend. This uses existing RPCs and needs no Realtime publication or migration. Unchanged revisions update status without rerendering the ledger or downloading its images again. Ledger RPCs have a 15-second abort deadline where supported; uncertain writes retain their UUID for idempotent retry.

Automatic refresh defers while a dialog or unsaved settings are open. The ledger content pauses during a request, while header navigation stays usable. Genuine revision conflicts keep local intent and confirmed remote data; explicit resolution archives local operations instead of discarding them. Background refresh does not silently rebase an open form. The header shows Synced, Syncing, Offline — changes saved locally, or Attention required and opens Cloud settings for recovery.

Offline saves keep UUID operation keys and queue order across reload. Successfully acknowledged operations leave the queue atomically with assigning the next expected revision. A lost response is safe to retry. A conflict or rejected save stops replay, retains the full local intent and fetches current cloud data. Network failures retain the queue without inventing a conflict.

Settings offers export of pending intent (explicitly **not Backup v3**). After review, “Use cloud version; archive pending intent” requires confirmation and preserves the queued intent in the owner cache while selecting current cloud data. No force-overwrite option is provided. Archived intent remains exportable. Rollback is blocked while active pending operations remain; resolve or archive them explicitly first.

Sign-out clears the visible runtime and locks the page, but does not delete cache or recovery material. A different account cannot display or upload the bound owner's cache. A temporarily offline tab with its existing Auth session can display its owner-bound cache. If no session is available (for example a new browser session), authentication is required before private cached data is displayed. Auth tokens remain separate under `50a-supabase-auth` in localStorage; the SDK restores and refreshes the session. Private cached data remains locked until owner verification succeeds.

## Activation and rollback

Choose **Check cloud ledger**, then **Use existing cloud ledger on this device** and confirm. Joining verifies the current account, contract capabilities, owner-bound records, relationships and strict Backup v3 state validation. It downloads the current ledger, retains a verified v3 backup of this device's local ledger in IndexedDB, verifies display values, then commits the local mode flag. It does not call `ledger_apply`, upload local records, or merge two ledgers. Local records and IndexedDB evidence remain untouched. Cloud evidence remains available through the existing authenticated download path; joining does not pre-download every image for offline use.

Preparation failures leave local mode usable. The final account, local ledger, mode and owner cache are checked again before committing. Existing pending cloud operations or evidence recovery block joining; they are never discarded. Archived intent is preserved. A crash before the mode flag leaves local mode selected; a crash after it resumes from the confirmed owner-bound cache. Recovery backups live under `cloud-before:<UUID>`.

**Return to local ledger** requires confirmation and returns to the original local value, without deleting cloud data, images, archived intent or recovery backups. Export the pre-cutover recovery backup from Settings if desired. Joining is not a migration or automatic reconciliation of unique local records; review those separately before any explicitly authorized upload.

Second-device bug diagnosis: activation previously passed `initial=true` into the original migration reconciliation, which required exactly 9 transactions / 48 items / 4 bills / 27 water events and fixed financial totals. Normal subsequent cloud activity therefore blocked new devices. Runtime joining now validates the current ledger, while the historical baseline assertion remains available for certification tests. Pre-activation compatibility also incorrectly required an unlocked `DeviceLedger`, which is only established during activation. It now checks the authenticated Supabase identity and repository capabilities directly. Foundation access, compatibility and ledger validation remain distinct checks.

The backend supports ongoing reads and incremental writes from multiple activated devices, durable offline queues and idempotent replay. It does not automatically merge independent local ledgers or conflicting edits. Existing revision conflicts preserve intent for explicit review.

## Existing features and limitations

Manual Backup v3 remains available. Online export refreshes confirmed cloud data first. Pending mutations block v3 export until reconciled or explicitly archived. Offline export requires confirmation and reports the timestamp of the cached confirmed ledger. Pending/archived intent export is a separate review artifact.

Google sync code remains available for local rollback, but its controls and background merge path are disabled in cloud mode. Imports, demo reload and clear-local controls are also disabled there. Phase 3 enables receipt/property capture through private Storage, with explicit interruption/cleanup recovery; see [cloud evidence](CLOUD-EVIDENCE.md). No new cloud photos are stored only in IndexedDB. No OCR, Alexa, image migration or Google retirement is included.

The service worker caches only allowlisted same-origin shell assets (v36). Supabase/Auth URLs, cloud configuration and private RPC responses are excluded. A cache upgrade does not activate cloud mode.

## Historical Phase 2B certification only

The counts and actions below describe the original migration checkpoint, not current second-device activation requirements. Do not remove current records to reproduce these totals.

### Mac/disposable production verification

1. Merge/deploy only after PR review. Open the updated hosted app in a disposable Mac browser profile, or a Mac profile whose current local ledger can be backed up. Do not start on the authoritative phone.
2. In Settings → Cloud ledger, send a Magic Link and open it in that browser/profile. Confirm the receiving tab is signed in. Use the deployed production origin; a preview needs its exact callback URL explicitly allowlisted in Supabase.
3. Click **Check cloud ledger**. Require 9 transactions, 48 items, 4 monthly bills, 27 water events and reconciliation PASS. Stop on a mismatch.
4. Click **Use cloud ledger on this device** and confirm. Require Cloud mode/Connected, pending changes 0 and conflicts 0. Export the pre-cutover recovery backup and retain it.
5. Select September 2026 and verify expenses $139.93, housing/utilities $123, groceries $16.93; recurring run-rate $1,119, monthly savings $652.38, annual savings $7,828.56. All-period expenses are $1,524.52; Waterdrop has 27 events.
6. Reload; confirm Cloud mode persists. Sign out; confirm the ledger is hidden. Sign in again as the same owner; confirm it reloads correctly. A different account must remain locked out of the bound cache.
7. Test offline display/queue in the disposable environment first. Reconnect, require pending count zero, and verify no duplicate rows. To test rollback, choose Return to local ledger; the preserved prior local generation must reappear.

Hosted Magic Link delivery and installed phone behavior require this manual verification. Automated browser tests use isolated profiles and synthetic Auth/transport, not the production user's tokens.

### Historical initial phone cutover

After the Mac production checks pass and the user explicitly approves phone cutover:

1. Keep the certified backup and export a fresh backup of the phone's current local ledger. Open the updated production PWA and sign in as the same owner.
2. Check the cloud ledger and require the certified initial reconciliation. If phone/local data changed after certification, stop to review those differences; activation does not upload them.
3. Choose Use cloud ledger on this device, read the confirmation and activate. Export the phone's pre-cutover recovery backup.
4. Verify the same values, reload persistence and privacy behavior. Only then perform the cross-device tests below.

### Historical phone + Mac test plan and cleanup

Use only visibly named temporary records; never edit certified payments for a test.

- Mac: create `Cloud Sync Test` with one item, $1.23, category Other / bucket Housing one-time. Phone: refresh and verify it.
- Phone: edit that item to $2.34. Mac: refresh and verify. Then edit the temporary transaction and choose **Delete transaction**, confirm, and refresh both devices. Require return to 9 transactions and 48 items.
- Phone: add one gallon. Mac: refresh and verify 28. Undo the **new test event** on the device showing it as the latest event; refresh both to 27. Do not undo a certified historical gallon.
- Use a temporary recurring bill for an offline/conflict exercise in an isolated synthetic environment. On production, if testing a bill change, record its exact prior amount, change only with explicit user approval, then restore that amount and verify the $1,119 run-rate. Deactivation does not delete a test bill, so do not create production test bills merely to exercise cleanup.
- Conflict: in synthetic/disposable testing, keep an edit open on Mac, commit a change from another client, then save the stale Mac edit. Require visible conflict and preserved pending intent, not silent replacement. Export intent before explicitly selecting/archiving to the cloud version.

## Validation commands

```sh
npm test
npm run test:backup
npm run check
npm run test:rls
npm run test:cloud
npm run build
npm run test:cloud:browser
git diff --check
```

Database tests create their own socket-only PostgreSQL clusters and synthetic owners. Browser tests create disposable Chromium profiles; `PLAYWRIGHT_MODULE` and `CHROME_EXECUTABLE` may select installed tooling. `MOBILE_TEST=1` uses a 390×844 touch viewport and enables the service worker. This tests the mobile shell and cache behavior, not installation on a physical iPhone. Production validation uses only baseline/RPC reads and rolled-back policy probes; no test business records are inserted there.

## Automatic multi-device synchronization verification (shell v36)

Root causes addressed: one-shot `ifAvailable` Web Lock acquisition never retried, background holders retained locks, pagehide/pageshow state could diverge, Android visibility/resume had no refresh hook, and compatibility checks treated all newer revisions as open-form conflicts. The other phone cannot hold a browser-local lock; the physical OnePlus lock holder was not inspected. Same-profile contention and lifecycle failures are reproduced with synthetic browsers.

Run `npm run test:sync:browser` for two independent mobile contexts using one synthetic backend: both directions, Waterdrop/expenses, polling, offline reload/replay, lost acknowledgements, concurrent edit recovery, same-browser lock handoff, and 320/390/1280px status layout. Unit tests also cover lock cancellation/reacquisition, independent profiles, in-flight safety, unchanged/open-form compatibility, and cache compare-before-write. Existing auth, cloud, evidence, backup and offline suites remain required.

Deployment: review and merge only after approval; deploy shell v36 through the established Vercel workflow. No Supabase migration, contract change, publication or financial-data rewrite. This branch includes the second-device activation fix. Keep durable queues, original local data and recovery material intact. Both devices must load the new shell once; a still-running older page retains its old locking behavior until updated.

Physical acceptance after approved deployment: load v36 on Moto and OnePlus with the same owner and existing activation. Add a real intended gallon on Moto, reopen/resume OnePlus and confirm it appears without Settings. Make a separately approved expense on OnePlus, resume Moto and confirm it appears once. Test airplane-mode recording and reconnection only with intended or explicitly approved test records; confirm zero pending/errors. For conflicts use disposable data first; verify both versions remain reviewable. Never clear storage, repeat activation, or delete queued operations to recover. Closed PWAs cannot upload until reopened; online visible peers catch up within the polling interval, and resumed peers check immediately.
