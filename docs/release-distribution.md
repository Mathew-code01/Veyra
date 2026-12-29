# VEYRA Desktop: GitHub Release and Update Guide

## Current status

The last stable code version is `0.5.7`. The current published Early Access prerelease is `0.5.8-beta.2`, published on 2026-12-14 from commit `da7186d` as a GitHub prerelease; it is not marked stable or latest. It carries 24 public assets: Windows NSIS and portable packages, macOS x64/arm64 DMG and ZIP, Linux AppImage, DEB, RPM, and tar.gz, SHA-256 checksums, `beta*.yml` updater metadata, and a published `release-manifest.json`. These packages are unsigned previews. `0.5.8-beta.1` (2026-12-11) remains published for reference, but its Windows package is broken: it contained no renderer, resolved the renderer path one directory too shallow, used a history router that cannot match a `file://` URL, and aborted startup when the platform endpoint was unconfigured. Do not direct Windows users to beta.1. The website offers the current prerelease as a clearly labelled preview without replacing the stable channel; the stable channel correctly reports no release because `0.5.7` has no public Release. `0.5.8-beta.3` is prepared on `main` as the next Early Access prerelease; it is not published until its matching `v0.5.8-beta.3` tag workflow passes and the release is explicitly approved. `0.5.8-beta.2` defaulted to the Stable channel, so Beta.2 installations only discover `0.5.8-beta.3` when the Beta channel was selected in Settings. `0.5.8-beta.3` defaults prerelease builds to the Beta channel when no channel has been saved and still respects an explicit Stable choice.

## Supported build targets

| OS | Architecture | Packages | Update path |
| --- | --- | --- | --- |
| Windows | x64 | NSIS `.exe`, portable `.exe` | NSIS uses `electron-updater`; portable is manual only |
| macOS | x64, arm64 | DMG and ZIP | ZIP supports `electron-updater` only for signed/notarized builds |
| Linux | x64 | AppImage, DEB, RPM, `.tar.gz` | AppImage uses `electron-updater`; DEB/RPM/archive updates are manual or via the distro |

Windows ARM64 and Linux ARM64 are not configured. macOS builds are separate x64 and arm64 packages, not universal. Do not advertise a package unless its artifact is present in the published manifest. The Linux RPM is uploaded by both CI and release workflows.

## GitHub-only release architecture

- A version tag must point to a commit already on `main` and exactly match `package.json`. The workflow runs verification and builds, generates checksums and updater metadata, and creates a draft GitHub Release.
- The staging workflow checks tag/package version equality, every required file, checksums, manifest URLs, updater metadata, and uploaded draft assets.
- After all assets and updater metadata are verified while the release is a draft, a `-beta.N` Early Access release is automatically published as a prerelease. Stable releases remain drafts; only `Publish approved release`, manually dispatched from the repository's default branch for an existing draft tag, can publish them. Stable publication rechecks the release and requires signed Windows and signed/notarized x64 and arm64 macOS packages. Configure the `release-approval` GitHub Environment with required reviewers before enabling stable publication.
- The CI Security Scan must pass `npm audit --audit-level=high`; audit failures are not suppressed. Run #203 reported 44 findings (26 moderate, 15 high, 3 critical), including high-severity Electron and React Router advisories and critical `shell-quote` findings. `sharp` had no fix available in that run. Do not publish until the current dependency audit is clean or each remaining finding has a reviewed, evidence-based disposition.
- Stable tags are `vX.Y.Z`; beta tags are `vX.Y.Z-beta.N`. Both must exactly match `package.json`. No feature-branch push or pull request publishes a public release.
- CI artifacts are short-lived verification outputs, not public downloads. Published installers, `latest*.yml` / `beta*.yml`, blockmaps, `release-manifest.json`, checksums, and readiness notes are attached to a GitHub Release.
- The manifest contains the canonical GitHub asset URL, byte size and SHA-256 for each package. Electron's update metadata includes electron-builder SHA-512 values and the updater's native platform validation.
- `GITHUB_TOKEN` is sufficient. Workflow permissions are read-only by default; only the draft-staging and manually approved publication jobs receive `contents: write`. No PAT or storage credentials are needed.
- The generic `VEYRA_UPDATE_FEED_URL` is unset by default. GitHub Releases is the default updater provider. No Cloudflare account, R2 bucket, or Cloudflare environment variable is used or required.

GitHub Releases is not unlimited or a guaranteed CDN. Retain a reasonable number of stable releases because older installers and differential blockmaps may still be referenced. GitHub Actions has runner-minute and artifact-retention limits; unauthenticated GitHub API requests are rate limited. The website caches its release lookup for five minutes and presents a branded no-release or temporary-service-error state for API/network/manifest failures. Monitor release asset availability and API throttling before scaling; do not assume free hosting has an SLA or unlimited bandwidth.

## Create and publish an Early Access prerelease

1. Choose an unused version such as `0.5.8-beta.1`; update `package.json` and the lockfile with the package manager, and integrate the commit into `main`.
2. Run `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:release`, and `npm run build`.
3. Ensure the Security Scan passes and confirm the release workflow's supported Windows, macOS, and Linux artifacts in the readiness report. Beta builds may be unsigned previews and must be described as such.
4. Push a new matching tag, for example `git tag v0.5.8-beta.1` and `git push origin v0.5.8-beta.1`. Never reuse a tag or overwrite an existing Release. A tag pointing outside `main` is rejected.
5. The workflow creates a draft, verifies every asset and updater file against the manifest, then publishes the verified Early Access prerelease automatically. A failed workflow may leave a draft; review and repair it deliberately, never assume it was published.

Beta metadata is named `beta.yml`, `beta-mac.yml`, and `beta-linux.yml` and is uploaded with the release. Stable users exclude prereleases. Beta users opt in from Settings, and `0.5.8-beta.3` prerelease builds default to Beta when no channel has been saved while still honoring an explicit Stable selection; `electron-updater` uses its beta channel while retaining downgrade protection. Electron Builder's GitHub provider always writes `latest*.yml`, so the Early Access staging job renames those files before manifest validation and upload.

## Publish a stable release

Stable releases are blocked unless Windows Authenticode signing and macOS code signing plus notarization pass. Before creating a stable tag:

1. Set a new stable semantic version in `package.json` and its lockfile.
2. Configure GitHub Actions secrets:
   - `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` for the Windows signing certificate.
   - `MACOS_CERTIFICATE_P12` (base64 encoded), `MACOS_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID` for macOS signing/notarization.
3. Optionally set the repository Actions variable `MINIMUM_SUPPORTED_VERSION` to a valid stable or beta version no newer than the new release. Leave it unset for an optional update. The build validates the version and publishes it as a constrained policy field; it is not free-form remote text.
4. Test the signed and notarized packages on their target operating systems, then push the matching unused tag (for example `v0.5.8`). The tag workflow only stages a draft.
5. Review the draft, then manually dispatch `Publish approved release` from the default branch with the exact tag after founder approval. The workflow rechecks assets and signing state before publication.
6. Verify the Release is public, not a draft or prerelease, and that all assets, checksums, `latest*.yml`, manifest, and signing state are present.

Do not treat a CI artifact as a release. Do not publish a stable release from an unverified or unsigned build.

## Website downloads

The homepage CTA, navigation Download button, footer Download link, and other desktop download CTAs route to `/download`. The page requests the latest non-prerelease GitHub Release, validates the attached manifest against the Release API's uploaded asset metadata, and offers branded `/download/{windows|macos|linux}` redirects. These redirect only to the exact validated asset URL; errors stay on VEYRA's site with a retry action. For temporary API/manifest failures and download verification errors, the page also offers a safe external "View releases on GitHub" link (`target="_blank"`, `rel="noopener noreferrer"`). When no stable release exists yet (`not-found`), the page keeps the honest pre-launch state without that fallback. The release URL is passed server-side from the validated repository setting. Linux formats remain manual choices; the page does not choose a package manager format for the visitor. macOS architecture selection remains manual because browsers do not reliably expose Apple Silicon vs Intel.

The website's server-side `VEYRA_DESKTOP_REPOSITORY` setting may select the GitHub repository (default `Mathew-code01/Veyra`). No manifest URL, download base URL, CDN, platform API, or cloud-storage secret is required.

## Automatic update behavior and limits

- Packaged apps check after startup and every six hours when automatic checks are enabled. Settings offers a manual check and channel/automatic-check controls.
- Updates download only after user consent. Progress and failures are surfaced. Installation requires a user action or previously approved install-on-quit and never bypasses active-session protection.
- A downloaded, verified update stays ready to install across later no-update checks and transient check failures. Re-offering the same version keeps the downloaded state; channel switches reset offered/downloaded state and progress, and are rejected while checking, downloading, or installing.
- A minimum version, when configured, is persisted after a successful update check. A required release blocks starting a new interview and directs the user to Settings > Updates; active sessions are not terminated. Offline users see an honest failure, and no new remote policy can be learned while offline.
- The policy accepts only a version matching the updater metadata's release version and validates that it is no newer than that release. It cannot provide arbitrary commands or scripts. Package installation still depends on platform-native validation; SHA-256 is integrity data, not proof of publisher identity.
- Windows NSIS is the supported Windows automatic update path. Windows portable updates manually. Do not disable `electron-updater` signature verification; unsigned previews cannot offer the same publisher authenticity as signed releases.
- macOS unsigned builds may trigger Gatekeeper and are not notarized production distribution. A stable release is blocked until signing and notarization pass.
- Linux AppImage is the only supported in-app Linux update format. DEB/RPM/archive users update manually or with their distribution tooling.

## Manual installer and update testing

For each package, install on the named operating system, record the application version and architecture, launch it, confirm user data is preserved, and test uninstall behavior. For automatic updates, install an older signed build, publish a newer build on the same channel, verify check/download/progress/signature handling, defer while an interview is active, then approve restart/install and confirm the new version launches. Test offline checks and interrupted downloads. A workflow pass is not an installation or end-to-end update test.

## Troubleshooting

- **No stable download shown:** Check the GitHub Releases page for a published stable release and `release-manifest.json`; drafts and prereleases are not the website's stable default. The Download page offers a separately labelled Early Access preview when a valid prerelease exists.
- **Update metadata 404:** Confirm the channel-specific YAML file is attached to the same Release as the package and has the same version/tag.
- **Signature or notarization failure:** Do not publish stable. Check the Actions signing report and certificate secrets.
- **Windows app starts with no window:** Fixed in `0.5.8-beta.2`. The packaged build must contain `client/dist`, resolve it from `app.getAppPath()`, use hash routing under `file://`, and ship a platform API URL. A build that fails these now shows an error dialog instead of exiting silently; `scripts/verify-build-outputs.js` checks the packaged inputs before `electron-builder` runs.
- **Portable Windows or Linux DEB/RPM:** Use the manual release/package-manager update path.
- **No update available on beta:** Confirm the app is on Beta Channel and the release tag uses `-beta.N`. `0.5.8-beta.2` defaulted to Stable; select Beta in Settings on that version to discover `0.5.8-beta.3`.
- **API unavailable or rate-limited:** The website falls back to GitHub Releases; check the Actions summary, GitHub status and public asset URLs.

## Future providers

GitHub Releases is the only enabled distribution provider. A future provider can implement the existing generic HTTPS feed boundary, but must be opt-in, disabled by default, independently verified, and must not introduce a requirement for Cloudflare or another paid storage service. Any migration requires a separate design, test plan, and approval.

## Implementation handoff (2026-12-06)

- Desktop source changes are on `feat/desktop-cross-platform-distribution` based on `28e00db`; website source changes are on the same-named branch based on `363e47e`. Task-specific changes are committed separately from unrelated existing work. The Platform repository was not modified; its existing worktree change is unrelated.
- Local desktop checks: `npm run typecheck`, `npm run build`, `npm run test:release` (6/6), focused updater/packaging/runtime tests (20/20), and `npm run lint` passed; lint reports one existing React Hook dependency warning. `npm run build` produced the client and preload/runtime build outputs, not platform installers.
- Local website checks: typecheck, lint, production build, and `tests/desktop-release.test.ts` (13/13) passed after the final header change.
- Production-mode browser verification: `/download` and the home page rendered at 1440px and 390px widths. Home-page/header/footer download CTAs route to `/download`; the download page shows the no-stable-release state, two unavailable package cards, no direct release-asset links, working GitHub Releases fallbacks, and no broken images or horizontal overflow.
- Workflow and builder YAML parsed successfully; tag-only release triggers, default read-only permissions, publish-only `contents: write`, RPM upload coverage, and absence of R2 configuration were checked. `actionlint` is not installed.
- Desktop commit `2026ea5d79eb6c2ca0a668d8e590df839e5130be` and website commit `1d79c076e10154715a31d84b664f2e598d80082f` were pushed to their respective `feat/desktop-cross-platform-distribution` branches. No main-branch merge was performed. No tag or GitHub Release has been created; there are no public release assets.
- Desktop CI run #201 (`47706259920`) failed on the clean checkout: typecheck could not resolve two uncommitted Settings UI imports, the full test suite ran before generated icons existed (350/351 tests passed), and Linux packaging stopped at that same typecheck failure. Lint and the CI Security Scan passed. Follow-up commit `9004a155` removed the missing Settings imports, generated icons before tests, and deleted the zero-byte duplicate `.github/workflows/security.yml` (its run `47706258328` failed before creating jobs; the CI workflow already runs the Security Scan). CI run #202 (`47707206488`) passed typecheck, lint, and security, but the packaging test still failed (350/351): the local multi-resolution icon generator was not included in the first commit, so CI generated a single-entry ICO. That generator is included in the next follow-up; rerun CI before claiming it verified.
- CI run #203 subsequently produced Windows, macOS, and Linux package artifacts, including Linux RPM, but no installer was installed or used for an end-to-end update. The run does not establish successful target-machine installation or updater behavior. macOS signing/notarization still needs target verification.

Review the completed CI run and release workflow before any tag or release approval. A human must test installers on each supported operating system and run same-channel update tests from an older installed build. Do not publish a stable release until signed Windows and signed/notarized macOS artifacts have been verified.

## Follow-up hardening (2026-12-07)

- Run #203's Security Scan looked green only because the audit step used `continue-on-error`. Its `npm audit` output reported 44 vulnerabilities: 26 moderate, 15 high, and 3 critical. The log includes high Electron and React Router findings, critical `shell-quote`, and high `sharp` dependency advisories for which that run reported no fix. The annotation was a genuine dependency audit failure, not a false positive; no finding has been declared resolved here.
- Run #203's signing logs explicitly reported Windows executables unsigned and macOS builds without the `CSC_LINK` secret; Intel and Apple silicon reports were both `signed=false`, `notarized=false`. Linux assets were integrity-hashed, but no publisher-signing claim was verified.
- CI and the release verification job now fail on high or critical npm audit findings. The release tag workflow stages stable tags as drafts only; stable publication requires the separate manually dispatched workflow and founder approval. Early Access beta tags are published automatically after verification. Stable publication additionally requires signed Windows and signed/notarized Intel and Apple silicon Mac packages.
- This disposition was recorded before publication. The first Early Access package version, `0.5.8-beta.1`, has since been published as a GitHub prerelease from `095844d` after the high/critical dependency audit passed and all assets were verified. Signing is accurately reported but is not a beta prerequisite. Stable publication remains separate and approval-gated.
- Branded website redirects now select only validated published assets. Originally no GitHub Release fallback was exposed; the 2026-12-26 Website PR #5 supersedes that for temporary API/manifest failures and download verification errors by adding a safe external GitHub Releases link, while `not-found` (no published release yet) keeps the honest pre-launch state.

## Dependency audit disposition (2026-12-11)

- `npm audit --audit-level=high` passes on the current `main` lockfile. The earlier high-severity `tar <=8.0.1` finding was resolved by overriding `node-gyp` to `13.2.0`, which depends on the patched `tar` line, and pinning a single `tar@8.1.7` across `app-builder-lib`, `kokoro-js`, and `node-gyp`. The previous attempt failed because `tar@8.0.2` was incompatible with `node-gyp@12.4.0`; the `node-gyp` upgrade is what makes the patched tar line work.
- `node-gyp@13.2.0` is a forced major bump from the `^12.2.0` that `@electron/rebuild@4.2.1` declares. Electron packaging sets `npmRebuild: false`, and the supported Windows, macOS, and Linux packages are built by CI and the release workflow on each native runner. The `better-sqlite3` native SQLite module and `onnxruntime-node` local AI runtime remain installed; do not remove them. Re-check packaging after any further `node-gyp` change.
- The release workflow now sets `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` and `ONNXRUNTIME_INSTALL_CUDA=skip` to match CI. `onnxruntime-node`'s optional Linux CUDA download pipes through a tar streaming call that tar 8 no longer provides; the bundled CPU ONNX Runtime used by local AI is unaffected. Do not re-enable that optional CUDA download until `onnxruntime-node` is upgraded and tested with the patched tar line.
- Fifteen moderate findings remain across these toolchain dependencies:
  - `esbuild <=0.24.2` (GHSA-67mh-4wv8-2f99), reached through Drizzle Kit's legacy `@esbuild-kit` loader. A malicious website can make a developer's running vulnerable development server issue requests and reveal responses; this is a development-tool exposure, not a packaged-app runtime dependency.
  - `glob <=14.0.5` (GHSA-c6wh-w8c3-cv3g), reached through Electron Builder. An absolute ignore pattern can be bypassed when the build root or working directory contains braces, potentially affecting build-time file selection.
  - `minimatch 7.0.0` through `11.0.7` (GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4), reached through lint/build tooling. Crafted patterns can cause excessive matching work, and `minimatch.escape()` can produce a pattern that does not match the literal input exactly.
- The non-forced audit fix cannot remove these moderate findings without breaking dependency changes; `npm audit fix --force` proposes downgrading Drizzle Kit to `0.18.1` and Electron Builder to `25.1.0`. Those changes were not applied. The remaining findings are disclosed rather than suppressed, and the CI high/critical audit remains enabled.
- The high-severity `tar` finding is resolved safely and the lockfile passed main-branch security, test, typecheck, lint, and supported-platform packaging jobs. The first Early Access tag, `v0.5.8-beta.1`, was published after those jobs were green.

## Dependency audit update (2026-12-26)

- Branch `fix/desktop-security-overrides` adds targeted, version-scoped overrides instead of global upgrades: `plist@6.0.1`, `minimatch@7.0.0 - 11.0.7 -> 11.0.22`, `semver@6.0.0 - 6.3.1 -> 6.3.2`, `semver@7.0.0 - 7.8.5 -> 7.8.6`, and `esbuild@0.18.20 -> 0.28.2`. Older `minimatch` lines used by unrelated tooling are intentionally untouched.
- `plist@6.0.1` is ESM-only. Its namespace require compatibility with the compiled `app-builder-lib` usage was smoke-tested with a `plist.build` -> `app-builder-lib` `parsePlistFile` round trip.
- Verification on the branch: `npm audit --audit-level=moderate` reports 0 vulnerabilities; `npm ls esbuild --all` has no invalid/conflicting entries; `electron-builder --version` and `drizzle-kit --version` work; typecheck, lint (one pre-existing warning), `veyra:secret:check`, `test:release` 8/8, focused Vitest 25/25 and the full test suite pass after generating icons locally.
- This disposition does not alter any already-published release. Re-run the full CI Security Scan and supported-platform packaging jobs after merging.

## Distribution and updater follow-up (2026-12-26)

- Prepared Desktop PR #5 (`fix/desktop-updater-state`) with updater state preservation, channel-switch guards, Settings UI state handling and 19/19 focused updater tests.
- Prepared Desktop PR #6 (`fix/desktop-ai-provider-wiring`) with policy model classification lookup, persisted execution-mode/preferred-model resolution (fail-closed local-only default), canonical `cloud:<providerId>` registration and runtime/live-guidance provider/model wiring; 47/47 focused tests pass, typecheck and lint pass.
- Prepared Website PR #5 (`fix/download-github-fallback`) with the safe GitHub Releases fallback described above; 21/21 website release tests and `tsc --noEmit` pass.
- These branches are not merged and no release or tag was created or modified. Interactive installer and automatic-update end-to-end testing remains outstanding on target operating systems.
