# Electron startup verification

`npm run build` followed by `npx playwright test` launches the real Electron
main process and packaged renderer, then verifies:

1. the application reaches a **non-blank** workspace (`#root` has children),
   the preload bridge answers `app.getVersion()` with `0.5.8-beta.2`, and the
   startup splash is gone (exactly one window remains);
2. a **second launch** with the same profile cannot acquire the single-instance
   lock, exits with code 0, and does not open a second workspace;
3. the **splash stage update** script moves the visible label, progress bar and
   ARIA value under the splash's `default-src 'none'` CSP with no CSP
   violations. This is a regression guard: the splash originally used an inline
   script, which the CSP silently blocked, freezing progress at 5%;
4. **quitting while startup is still initializing** exits within the shutdown
   grace period. This guards the race where `before-quit` was registered only
   after initialization, letting bootstrap create the main window after quit
   had begun.

Screenshots are written to this directory. `startup-splash.png` is captured
while services are still initializing and `startup-workspace.png` after the
workspace is ready, both on Windows 10 22H2 (build 19045, x64) from branch
`feat/desktop-reliability-and-ci`.

`dev-launcher-workspace.png` is from the development renderer (`vite` on an
isolated port) plus the compiled Electron main process with a fresh
`--user-data-dir`, verified separately from the Playwright suite and the
packaged build. It shows the first-run onboarding workspace at version
`0.5.8-beta.2`.

## Packaged Windows build

`scripts/verify-packaged-windows.mjs` verifies the unpacked packaged
executable separately from the development E2E suite. It launches the real
`VEYRA.exe` with an isolated `--user-data-dir` and a remote debugging port,
attaches over CDP, waits for the mounted workspace, reads the packaged version
and diagnostics report, captures `packaged-workspace.png`, then launches a
second instance of the same executable and requires it to exit with code 0
while exactly one workspace window remains.

```powershell
npx electron-builder --win --x64 --dir --config electron-builder.yml `
  --config.directories.output=<output-dir> --publish never
node scripts/verify-packaged-windows.mjs --exe=<output-dir>\win-unpacked\VEYRA.exe
```

Verified locally on Windows 10 22H2 (build 19045, x64) on 2026-12-16:
first packaged launch after a clean build reached the settled workspace in
15.5 s; a warm relaunch reached it in 5.1 s. Version `0.5.8-beta.2`,
diagnostics outcome `ready` with redaction, second instance exit code 0, one
workspace window. The unpacked build was 1.29 GB (388 MB `app.asar`, 239 MB
`VEYRA.exe`) and the package was unsigned (no signing certificate configured).

CI runs the same suite in the `e2e-windows` job and uploads this directory with
the failure traces from `test-results/e2e`.

## Manual companion checks

These are not automated because they need an interactive desktop:

- Double-click the desktop shortcut while VEYRA is already open: the existing
  window is focused, no second process survives. Covered automatically above
  with a real second Electron process; confirm it visually once per release.
- Force a renderer crash from DevTools (`Process > Crash`) while an unsaved
  draft exists: the window reloads up to twice, then shows *Reload window /
  Open diagnostics folder / Quit*. The database file is untouched.
- Block startup (for example, make `veyra.db` read-only) and confirm the
  startup recovery dialog offers *Restart VEYRA / Open diagnostics folder /
  Quit*, names the failure category, and states that no data was deleted.
