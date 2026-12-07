# Desktop premium experience pass

Date: 2026-12-07
Branch: `feat/desktop-premium-experience` (stacked on `feat/desktop-cross-platform-distribution` @ `bdb1e08`)

## What this pass changes

| Area | Change |
|---|---|
| Brand | The desktop renderer now uses the official VEYRA mark from the website repository (`veyra-website/public/brand/veyra-mark.svg`) in the app shell, onboarding, header, overlay, favicon and app icon. The previous wing recreation is no longer used in renderer UI. |
| Design system | Added `client/src/styles/experience.css` with semantic token aliases, page/panel typography helpers, input/label primitives, motion helpers and reduced-motion fallbacks. Existing `globals.css` and shared primitives were left untouched to avoid overwriting the in-progress design-system work on the base branch. |
| App shell | Navigation is grouped (Workspace / Prepare / Record), collapsible with persisted state, and shows the real account/provider state in the footer. The header derives the current section from the route, exposes a real overlay action when the desktop bridge provides one, and surfaces bridge availability honestly. |
| Dashboard | Rebuilt around real IPC data: practice sessions, provider status, hardware assessment and account state. Readiness rows link to the screen that can change each state. No mock statistics or invented metrics are shown. |
| Live copilot | Rebuilt as a session workspace: explicit idle/active/paused/completed states, real microphone start/stop through the audio IPC contract, a local transcript of analysed questions, selectable guidance, evidence provenance, cautions, follow-ups and honest empty/error states. Screen-context is labelled "Not connected" because no screen-capture IPC is exposed by this build. |
| Settings | New settings hub with AI & providers, Privacy & permissions and Updates sections, addressable with `?section=`. Privacy uses the existing permission hook and platform bridge; Updates reuses the existing updater UI. |
| Onboarding | Step progress is visible in the shell, mode selection is capped at the validated maximum of two paths with inline feedback, and the brand treatment matches the rest of the app. |
| Overlay | Official mark, live session state in the header, accurate copy about capture happening in the main workspace, and safe no-bridge handling for hide actions. |
| Window title / metadata | The real Vite entry document (repository-root `index.html`) now has the correct title, light theme colour and favicon. Previously the unused `client/index.html` was the only updated file. |
| Main process | Removed three duplicate app IPC registrations from `desktop/main/index.ts`; `desktop/ipc/app.ipc.ts` already owns `app:get-version`, `app:get-platform` and `app:get-environment`. The duplicate registration crashed startup with "Attempted to register a second handler". |

## Real integrations used

- `window.veyra.platform.getState` / `refreshAccount` (account and authorization)
- `window.veyra.practice.listSessions` (dashboard history)
- `window.veyra.providers.getStatus` / `setExecutionMode` (provider and execution mode)
- `window.veyra.hardware.getAssessment` (local runtime)
- `window.veyra.runtime.createSession` / `startSession` / `getState` / `processQuestion` / `pauseSession` / `resumeSession` / `completeSession`
- `window.veyra.audio.permissionStatus` / `requestPermission` / `startSession` / `stopSession`
- `window.veyra.overlay.show` / `hide` / `getState` / `setOpacity` / `setAlwaysOnTop` / `setSize`
- `window.veyra.updater.*` through the existing `UpdatesSettings` component
- `window.veyra.app.getVersion` / `getPlatform` / `getPlatformDetails` / notification permission

## Honest limitations

- Screen capture is not wired in this build. The live page states that instead of presenting an unavailable action as working.
- Cloud inference remains disabled by policy; the UI continues to say so.
- Updater behavior can only be fully exercised in a packaged build; the source-level UI and IPC contracts are present.
- The Dashboard, Live copilot, Settings and overlay screenshots used for visual review run the production renderer in Chrome with a mock bridge. They prove layout and interaction wiring, not OS behaviour.
- Profile, Documents, Preparation, History and Projects pages still use their existing layouts/colours. They were not rewritten in this pass; every navigation item continues to reach real functionality.
- The base branch's design-system and packaging changes (`globals.css`, shared UI primitives, `vite.config.ts`, `tsconfig.client.json`, updater files) remain uncommitted work by another agent. This branch was not used to rewrite or discard them.

## Verification (2026-12-07)

| Check | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npm run lint` | PASS (0 errors; 1 pre-existing `react-hooks/exhaustive-deps` warning in `usePermissions` callback) |
| `npm test` | PASS in the main worktree — 62 files, 351 tests. A clean detached-worktree rerun at the committed tip produced 346/351: two failures came from the other agent's untracked generated `build/icons/` assets and a flaky practice-session temp-database cleanup; neither touches this branch's files. |
| `npm run build` (typecheck + client + electron) | PASS |
| Clean checkout of the branch (`typecheck` + `build:client`) | PASS (detached worktree at the commit tip, no other agent changes present) |
| Production renderer screenshots (Chrome, mocked bridge) | Dashboard, Live copilot, Settings AI/Privacy/Updates, mobile Dashboard, overlay, onboarding — no console errors |
| Real Electron launch | PASS after the duplicate-IPC fix; window title `Veyra — Interview Studio`, real `window.veyra` bridge reports version `0.5.7`, platform `win32`, runtime/audio/updater APIs present, no console errors |
| Real Electron screenshots | `electron-first-run.png` (onboarding) and `electron-final.png` (Dashboard) captured over CDP from the actual Electron renderer |
| Real microphone / screen / provider / updater behaviour | Not exercised; requires a configured candidate profile, credentials and a packaged release |

## Launching

The Vite dev server binds but does not serve requests reliably on this machine. Two launch paths were used:

1. Full Electron with the production renderer:

   ```bat
   npm run build
   node scripts\dev-electron.mjs
   ```

   `dev-electron.mjs` expects a renderer at `http://127.0.0.1:5174`. If Vite hangs, serve `client/dist` statically on that port first (any static server with SPA fallback works), then run Electron.

2. Packaged-style Electron against the built renderer:

   ```bat
   npm run build
   set NODE_ENV=development
   set VEYRA_RENDERER_URL=http://127.0.0.1:5174
   node node_modules\electron\cli.js .
   ```

## Images

Visual evidence is stored in `C:\Users\MATTHEW\AppData\Local\Temp\opencode\desktop-shots` (not committed):

- `dashboard-1440.png`, `dashboard-mobile.png`
- `live-1440.png`
- `settings-ai-1440.png`, `settings-privacy-1440.png`, `settings-updates-1440.png`
- `overlay-420.png`, `onboarding-1440.png`
- `electron-first-run.png`, `electron-final.png`
