# Desktop–Platform–Website integration (verified snapshot)

Date: 2026-12-16.
Desktop branch: `feat/desktop-reliability-and-ci` (based on `origin/main` `32021e9`).
Sibling snapshots inspected read-only: Website `veyra-website-main-integration` (`7870528`), Platform `veyra-platform` (`aee75ce`).

This document describes the integration that actually exists in the code. It does not claim that live production sign-in has been exercised from this workstation.

## Responsibility boundary

- **Desktop (Electron main process)** owns local data, local models, documents, interviews, voice, capture, and the desktop account bridge. Tokens never enter the renderer, `localStorage`, URLs, or diagnostics.
- **Platform API** is the authority for identity, devices, entitlements, plans, credits, cloud AI authorization, and usage.
- **Website** hosts the browser-based Desktop authorization page (`/desktop-auth`) and the provider OAuth start/callback pages (`/login`, `/callback`).

## Desktop account bridge (`desktop/ipc/platform.ipc.ts`)

- All handlers verify that the IPC caller is the live main window (`getMainWindow()` sender match and not destroyed).
- **Email + password:** `signIn(email, password)` calls `POST /api/v1/auth/login` in the main process. Inputs are type/size validated. On success access token, refresh token, expiry, user identity, and a persistent installation ID are stored through `SecureCredentialStore` (OS-backed `safeStorage`) under the `__veyra_platform__` profile. Sign-in refuses to run if secure storage is unavailable.
- **Browser Desktop sign-in:** `browserSignIn()` creates `POST /api/v1/auth/desktop/transactions` with an X25519 public key and a random 32-byte poll secret, then opens `<websiteUrl>/desktop-auth?transactionId=<uuid>`. The website requires an authenticated user, calls Platform `GET /api/v1/auth/desktop/transactions/:id/browser`, encrypts the session envelope with X25519 + HKDF-SHA256 + AES-256-GCM and authorizes the transaction. The Desktop app polls status and exchanges the envelope using the poll secret in the `X-Desktop-Auth-Poll-Secret` header (never in a URL or log). It decrypts and verifies the session against `GET /api/v1/auth/me`, persists it, registers the device, and requires the device to become `authorized`.
  - Only one browser transaction may run at a time; cancel, expiry, 404/410, and auth failures end it. On failure/cancel the Desktop app issues a best-effort `DELETE` of the transaction.
  - Polling tolerates transient network errors and retries the exchange up to three times; the poll loop is bounded by the transaction deadline and a 10-minute client cap.
- **Google / GitHub OAuth:** provider OAuth is implemented by the Website + Platform (Supabase Auth) and is not a direct Desktop provider callback. Desktop reaches those flows only after the user signs in on the Website during browser Desktop sign-in. Website OAuth state is signed by Platform (`verifyOAuthState`), bound to the provider with a 10-minute expiry, and mirrored in an httpOnly website cookie that is compared on callback. Website session tokens live in Secure/SameSite cookies (refresh token httpOnly), not `localStorage`.
- **Refresh / expiry:** expiry timestamps tolerate invalid `expiresIn`; refresh is single-flight to protect rotating refresh tokens. A definitive 401/403 from refresh deletes only the Platform session envelope (installation ID and BYOK credentials stay). Transient network/5xx errors preserve the session.
- **Logout / revocation:** logout calls `POST /api/v1/auth/logout` best effort with the access token, then always deletes the local session envelope. Device registration uses a stable installation ID; `refreshAccount()` reports `authorized`, `pending`, `revoked`, or `not_registered` from Platform device data. Optional account endpoints degrade independently.
- **Account/usage display:** `refreshAccount()` reads profile, devices, entitlements, subscription, credits, usage, cloud allowance, AI modes, provider credential metadata, and pricing region from Platform. The renderer cannot supply authoritative plan, credit, user, or device IDs. Profile edits validate display name (≤100 chars) and locale (`xx` / `xx-XX`); AI mode changes are validated before sending.
- **External links:** `openWebsite` only opens allowlisted account/billing/devices paths on the configured website origin. Packaged builds default to `https://veyra-platform.onrender.com` and `https://veyra-al.vercel.app`; non-local URLs must be HTTPS.

## Automated verification (mocked, no real credentials)

`tests/unit/platform` coverage is in `tests/unit/desktop/platform-ipc.test.ts` (25 tests) plus existing security/credential-store suites. It exercises:

- email sign-in success and validation failures (bad email, short password, unavailable secure storage);
- credential persistence via the injected secure store, not renderer storage;
- browser transaction creation, poll secret header use, encrypted envelope handling, cancel/expiry/error paths, single-flight sign-in, logout deletion even when server logout fails;
- refresh rotation single-flight, invalid `expiresIn`, definitive 401/403 clearing only the session, transient failure preservation;
- main-window sender checks, profile/locale validation, AI mode validation, allowlisted website URLs, and account authorization states.

The tests use a local mock HTTP provider and mock credential store. They do not contact Platform, Supabase, Google, or GitHub.

## Live verification (manual, requires real accounts and backend)

1. Set `VEYRA_PLATFORM_API_URL` and `VEYRA_WEBSITE_URL` to a reachable staging/production deployment (or use packaged defaults).
2. Email/password: sign in with a confirmed test account, confirm the session survives restart, refresh after expiry, and sign-out revokes locally and server-side.
3. Browser Desktop sign-in: complete `/desktop-auth`, confirm the transaction is one-time, test cancel and expiry; verify no tokens appear in browser URL, Developer Tools storage, Desktop logs, or diagnostics.
4. Provider OAuth: on the Website verify Google and GitHub buttons appear only when Platform reports the provider configured, then complete each callback and check state-mismatch rejection.
5. Device lifecycle: register a device, verify pending/authorized, revoke from the Website and confirm Desktop reports `revoked`; test an expired/revoked session and offline refresh behavior.

## Observed sibling-repo follow-ups (read-only inspection; not changed here)

- **Website OAuth start CSRF token:** `src/components/auth/OAuthButtons.tsx` builds the `oauthStartAction` `FormData` with only `provider` and `redirectTo`, while `oauthStartAction` in `src/app/(auth)/actions.ts` requires `consumeCsrfToken(formData.get('csrfToken'))`. As inspected, the Google/GitHub start action will reject the submission for a missing CSRF token. This needs a Website change (fetch/include the CSRF token in the OAuth form data) before provider OAuth can complete.
- **Live provider configuration:** Platform OAuth endpoints require `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` or `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET`, and OAuth state signing requires `OAUTH_STATE_SECRET` in production. The Website shows provider buttons only when Platform reports them configured.
- **Desktop sign-in confirmation UX (hardening suggestion):** the Desktop app does not display a short confirmation code that the Website page also shows. Consider adding a user-visible code/device name to reduce transaction-injection phishing risk.
- No unrequested changes were made to Platform or Website code or production APIs.
