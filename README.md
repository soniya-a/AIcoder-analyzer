# AI Coder Analyzer

A React, TypeScript, and Vite application for a private coding-focus workspace. It includes Supabase email/password authentication, a persistent focus timer, on-device webcam estimates, optional local identity warnings, Coding Mode, Distraction Blocker, emergency unlock, and recorded-data reports.

The optional Chrome Manifest V3 extension enforces Coding Mode and Distraction Blocker policies for Chrome page navigations and supports a timed emergency unlock. Focus sessions are read from Supabase; webcam durations and blocked-navigation events are stored locally in the browser.

## Requirements

- Node.js 20.19+ or 22.12+
- A Supabase project

## Run locally

1. Install dependencies:

   ```sh
   npm install
   ```

2. Create a local environment file from the example:

   ```sh
   cp .env.example .env.local
   ```

   On Windows PowerShell, use `Copy-Item .env.example .env.local`.

3. In the Supabase dashboard, copy the project URL and the project's publishable key (or legacy anon key) into `.env.local`:

   ```dotenv
   VITE_SUPABASE_URL=https://your-project-id.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=your-publishable-key
   ```

   Existing projects using `VITE_SUPABASE_ANON_KEY` are also supported. These are browser-safe project values. **Never put a Supabase service-role/secret key in a `VITE_` variable or frontend code.**

4. Apply every SQL file in `supabase/migrations/` in filename order. You can paste them into the Supabase SQL Editor or apply them with the Supabase CLI after linking the project. If the dashboard reports that `focus_sessions.duration_seconds` is missing, apply the latest `20261107000000_reconcile_focus_session_duration.sql` migration, then reload the app.

5. In Supabase Authentication settings, configure the site URL and allowed redirect URLs for your local Vite origin (usually `http://localhost:5173`). Configure email confirmation according to your needs.

6. Start the frontend:

   ```sh
   npm run dev
   ```

   Open `http://localhost:5173`. The fixed port is required by the local extension messaging allowlist. Restart Vite after changing `.env.local`.

## Shared Chrome extension: Coding Mode and Distraction Blocker

Coding Mode and Distraction Blocker settings are saved per authenticated user in `coding_mode_settings` and `distraction_blocker_settings`. Apply all migrations before using the Filters page. Row Level Security limits each account to its own configuration.

To load the extension for local development:

1. Start the dashboard with `npm run dev` and open it at `http://localhost:5173`. The extension injects a local content-script bridge only into configured localhost dashboard origins.
2. In Google Chrome, open `chrome://extensions` and enable **Developer mode**.
3. Select **Load unpacked** and choose the project's `extension` folder.
4. If the dashboard tab was already open, reload it so Chrome injects the content-script bridge.
5. Sign in to the dashboard, open **Filters**, and select **Connect and sync**. This checks the extension through its content script; no extension ID needs to be copied or hard-coded. If the bridge is unavailable, the dashboard reports an error; check that the extension is enabled and inspect its service-worker errors from `chrome://extensions`.
6. Configure the enabled websites in the Coding Mode list; these form the focus-session allowlist even when Coding Mode itself is off. Save the list. Configure Distraction Blocker separately by selecting suggested sites or adding custom domains, then save that policy.
7. Start a focus session. The dashboard refuses to start it unless the connected Chrome extension verifies the authenticated user's active Supabase session and confirms the installed rules. Chrome blocks all ordinary HTTP/HTTPS top-level sites by default during focus; only enabled Coding Mode domains and the required dashboard/Supabase endpoints are exempt. Instagram, Netflix, YouTube, and unknown sites are blocked unless explicitly allowlisted.
8. Test both policies together: a site on the Coding Mode allowlist is exempt from the distraction blocklist, and the Filters page reports overlapping domains. Allowed-list precedence applies to conflicts. Stop or complete the session to remove the focus-session restrictions; Coding Mode's independent rule remains controlled by its own setting.

The extension uses `declarativeNetRequest` to enforce top-level HTTP/HTTPS navigations. Focus enforcement is default-deny and derives active-session state from a user-scoped Supabase query; it does not trust a dashboard claim. Coding Mode blocks domains outside the enabled allowlist while enabled. During focus, that same allowlist is applied regardless of the Coding Mode toggle. Distraction Blocker independently blocks selected domains only while both the blocker and a focus session are active. The allowed list takes precedence over a conflicting distraction entry. The dashboard origin, Supabase host (including authentication and recovery endpoints), and a short fixed list of emergency information domains are exempt. Chrome internal pages are outside these rules. The dashboard reports extension connectivity and verified policy synchronization separately. A disconnected or stale dashboard is not proof of enforcement; keep Chrome open to the signed-in dashboard during a session so lifecycle changes can be synchronized. If the dashboard disconnects, persistent restrictions remain until an authenticated sync confirms the session ended.

The extension requires `declarativeNetRequest`, `webNavigation`, `storage`, and `alarms` permissions. Blocked-navigation counts and recent events (domain and timestamp only) remain in local extension storage; page paths, query strings, and content are not collected or uploaded. The `webNavigation` blocked-attempt signal is a browser event heuristic and must be verified in Chrome.

The extension also requires the Chrome `alarms` permission for emergency unlock expiry. The Filters page requires recent password authentication verified from the Supabase access token before requesting an unlock, supports 5, 15, 30, or 60 minutes, and allows early restoration. Caller-supplied timestamps are not accepted as authentication evidence. The expiry deadline and original policy are stored locally by the extension; startup and expiry alarms restore policy rules. This feature only suspends the website rules in this extension. It does not change Supabase authentication or saved filter settings.

For a deployed dashboard, add its exact origin to `content_scripts.matches` in `extension/manifest.json` and to the extension's sender-origin validation in `extension/service-worker.js`, then reload the extension and dashboard. Do not use wildcard website origins. A normal website cannot enforce this policy in other browsers or desktop applications.

The dashboard passes the access token through a same-origin page/content-script bridge to the extension; the extension does not store it. The service worker accepts content-script messages only from this extension and validates the sender's dashboard origin. The Supabase publishable/anon key is browser-safe and is not a service-role key. Site domains are validated in both the dashboard and extension before dynamic rules are installed. Physical Chrome navigation is **NOT VERIFIED**: the installed Chrome build did not load the unpacked extension through the isolated command-line test, so the real policy/navigation path could not be exercised. Unit tests cover the policy and bridge logic; perform the GUI Chrome checks above before relying on enforcement.

## Available commands

- `npm run dev` — start the development server
- `npm run build` — TypeScript project check and production build
- `npm run lint` — run ESLint
- `npm test` — run unit tests for timer, filters, local face-template comparison, report aggregation, and extension policy/expiry
- `npm run preview` — preview the production build

## Database and security

The ordered migrations create:

- `profiles` — account display name, keyed to `auth.users`
- `user_settings` — per-user focus and break duration preferences
- `focus_sessions` — authenticated-user focus sessions, actual focused duration, and single-active-session protection
- `coding_mode_settings` — authenticated-user Coding Mode state and permitted website domains
- `distraction_blocker_settings` — authenticated-user Distraction Blocker categories and custom domains

RLS is enabled on all public tables. Policies scope reads and writes to the authenticated user ID, and table grants are limited to authenticated users. A database trigger creates each new user's profile and default settings. The frontend accesses Supabase using the public anon/publishable key; RLS, not a frontend-only route guard, protects database rows.

If Supabase environment variables are absent, sign-in and registration are not simulated: the app shows that setup is required, and protected routes remain inaccessible.

The focus timer migrations add saved active-focus duration and a unique partial index that prevents more than one active focus session per user. The forward reconciliation migration safely adds `duration_seconds` when a deployed database is missing it. The dashboard reads real session history and the authenticated user's settings; pause time is excluded from session duration. A timer snapshot is stored in browser local storage under a user-specific key and matched against the user's active database row on reload. If that snapshot is unavailable, the session is shown as interrupted and must be explicitly marked stopped before another session can start. Logging out stops and saves an active focus session before signing out.

The focus monitor requests camera access only after the user starts it. MediaPipe landmarks and head-position estimates are processed in the browser; video frames are not uploaded or saved. With explicit consent, the optional identity warning derives a geometric template from facial landmarks and stores it in browser local storage under the signed-in user. It is not uploaded or used for account authentication. This experimental comparison is not a robust face-recognition model and can produce false warnings or missed matches; delete enrollment from the monitor at any time. Webcam status durations are also local to the browser. The MediaPipe model is downloaded from Google when monitoring starts, so an internet connection is required to initialize the detector. Camera tracks and detector resources are released when monitoring stops or the component unmounts.

Reports use the authenticated user's actual `focus_sessions` records and existing RLS; there is no analytics migration or fabricated activity. The database records stopped sessions as `abandoned`, so reports cannot distinguish a manually stopped session from another abandonment reason. Webcam durations and Chrome blocked-attempt events are local to the current browser/extension and do not sync across devices. The blocked-attempt event data is a heuristic from Chrome navigation errors and may not precisely attribute which rule caused a block.

## Identity, emergency unlock, and reports smoke tests

1. In Dashboard or Focus, start monitoring and review the local identity notice. Check the consent box, select **Enroll current face**, then verify the owner estimate. To test unfamiliar-person warnings, enroll one person and test with another person in frame during a focus session. Delete enrollment or check consent again and use **Re-enroll current face**. These checks are experimental and are not security/authentication tests.
2. With the Chrome extension connected and a matching active policy, open **Filters → Emergency unlock**. Enter the account password, choose 5 minutes, and unlock. Confirm website rules are suspended, then select **Restore now**. For expiry testing, request an unlock and wait for its deadline; separately reload the extension during an active unlock and verify the deadline persists and restrictions return. Try an incorrect password and verify the unlock is rejected.
3. Open **Reports** and compare the daily/weekly summaries and session rows with actual `focus_sessions` records. Webcam durations appear only after local monitoring has recorded classified time. Blocked attempts appear only when the connected extension has recorded its local navigation events.
4. To check database ownership and isolation, run `supabase/tests/rls.test.sql` in the Supabase SQL Editor as a database owner after applying the existing migrations. No new database migration was introduced for these features.

Automated tests do not substitute for the camera, Supabase, or Chrome steps above. In this development environment, only the web app's unauthenticated login page was smoke-tested; no physical webcam, signed-in Supabase account, live migration/RLS execution, or Chrome extension navigation was available for end-to-end verification.

`npm test` checks focus timer behavior, Coding Mode and Distraction Blocker validation, policy conflict handling, and extension rule construction/reconciliation. To exercise database ownership and isolation, run `supabase/tests/rls.test.sql` in the Supabase SQL Editor as a database owner after applying every migration. The SQL test creates temporary users, sessions, and filter settings in a transaction, checks user isolation and write ownership, and rolls all test data back.
