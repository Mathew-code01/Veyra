# VEYRA desktop redesign — packaged verification captures

These screenshots were captured from an unpacked Windows package built from the
redesigned source (version unchanged at `0.5.8-beta.2`, built with
`npx electron-builder --win --x64 --dir --config electron-builder.yml --config.directories.output=dist/verify --publish never`).
The existing published beta.2 installers under `dist/` were not modified.

Environment: Windows 10 (10.0.19045), x64, isolated `--user-data-dir` per run so
no real user profile or credentials were used. The capture script drives the
packaged `VEYRA.exe` through Electron's renderer using Playwright's Electron
support.

## Scenario coverage

| Capture | What it shows |
| --- | --- |
| `01-onboarding-welcome.png` | First launch opens the integrated Welcome step inside the desktop shell. |
| `02-onboarding-account.png` | Account step reached after choosing the BYOK path. |
| `03-onboarding-resumed-account.png` | App terminated mid-onboarding and reopened; progress resumed at Account with Welcome preserved. |
| `04-onboarding-ai-byok.png` | AI setup step for user-owned keys. |
| `05-onboarding-privacy.png` | Privacy step explaining capture and external-request controls. |
| `06-onboarding-finish.png` | Finish step summarizing completed setup items. |
| `07-onboarding-complete.png` | Success screen shown after durable completion, before entering the workspace. |
| `08-dashboard-1440.png` | Dashboard at 1440×900. |
| `09-dashboard-1024.png` | Dashboard at 1024×720. |
| `10-dashboard-760.png` | Dashboard at 760×660 (compact navigation). |
| `11-settings.png` | Settings with AI/provider, privacy, updates, and about sections. |
| `11b-ai-setup.png` | Post-onboarding `/ai-setup` route: hardware profile, runtime, model compatibility. |
| `12-assessments.png` | Assessments page after onboarding. |
| `13-account.png` | Account page while running locally without an account. |
| `14-not-found.png` | Unknown-route fallback. |
| `15-dashboard-after-restart.png` | Completed setup survives a full restart; onboarding is skipped. |

## Checks exercised by the same run

- Pre-onboarding privileged `practice.createSession` IPC call is rejected by the
  main process, not just hidden by the renderer.
- Onboarding state persisted to `userData/onboarding-state.json` and mirrored to
  `localStorage` under `veyra.onboarding.state.v2`; no token- or key-like keys
  were present in `localStorage` after completion.
- `/analytics` redirects to `#/assessments`; unknown routes render the fallback.
- Onboarding is not shown again after a completed setup restart.

## Not covered here

- macOS and Linux runtime verification (unavailable on this Windows machine).
- A genuine version-to-version auto-update test (requires a later versioned
  release; beta.2 artifacts were intentionally left untouched).
- Real OAuth provider sign-in (requires live accounts; the optional account path
  and local BYOK path were exercised). OAuth unit/flow tests cover callback
  handling and redaction.
