# Electron startup verification

`npm run build` followed by `npx playwright test` launches the real Electron
main process and packaged renderer, then verifies:

1. the application reaches a **non-blank** workspace (`#root` has children),
   the preload bridge answers `app.getVersion()` with `0.5.8-beta.2`, and the
   startup splash is gone (exactly one window remains);
2. a **second launch** with the same profile cannot acquire the single-instance
   lock, exits with code 0, and does not open a second workspace.

Screenshots are written to this directory. `startup-workspace.png` is the
verification capture produced on Windows 11 (x64) from commit
`feat/desktop-reliability-and-ci`.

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
