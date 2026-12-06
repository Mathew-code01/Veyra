# VEYRA Desktop: GitHub Release and Update Guide

## Current status

The desktop application is version `0.5.7`. As checked on 2026-12-06, the GitHub repository has no release or version tag. The website therefore shows its coming-soon state and links to the GitHub Releases page; there are no public installer assets to test or advertise yet. Do not tag or publish a release until the required platform signing and release checks are ready.

## Supported build targets

| OS | Architecture | Packages | Update path |
| --- | --- | --- | --- |
| Windows | x64 | NSIS `.exe`, portable `.exe` | NSIS uses `electron-updater`; portable is manual only |
| macOS | x64, arm64 | DMG and ZIP | ZIP supports `electron-updater` only for signed/notarized builds |
| Linux | x64 | AppImage, DEB, RPM, `.tar.gz` | AppImage uses `electron-updater`; DEB/RPM/archive updates are manual or via the distro |

Windows ARM64 and Linux ARM64 are not configured. macOS builds are separate x64 and arm64 packages, not universal. Do not advertise a package unless its artifact is present in the published manifest. The Linux RPM is uploaded by both CI and release workflows.

## GitHub-only release architecture

- GitHub Actions verifies code, builds the platform packages, generates checksums and update metadata, and stages a draft GitHub Release.
- The release workflow checks tag/package version equality, every required file, checksums, manifest URLs, updater metadata, and staged Release assets before publishing.
- Stable tags are `vX.Y.Z`; beta tags are `vX.Y.Z-beta.N`. Both must exactly match `package.json`. No feature-branch push or pull request publishes a public release.
- CI artifacts are short-lived verification outputs, not public downloads. Published installers, `latest*.yml` / `beta*.yml`, blockmaps, `release-manifest.json`, checksums, and readiness notes are attached to a GitHub Release.
- The manifest contains the canonical GitHub asset URL, byte size and SHA-256 for each package. Electron's update metadata includes electron-builder SHA-512 values and the updater's native platform validation.
- `GITHUB_TOKEN` is sufficient. Workflow permissions are read-only by default; only the publish job receives `contents: write`. No PAT or storage credentials are needed.
- The generic `VEYRA_UPDATE_FEED_URL` is unset by default. GitHub Releases is the default updater provider. No Cloudflare account, R2 bucket, or Cloudflare environment variable is used or required.

GitHub Releases is not unlimited or a guaranteed CDN. Retain a reasonable number of stable releases because older installers and differential blockmaps may still be referenced. GitHub Actions has runner-minute and artifact-retention limits; unauthenticated GitHub API requests are rate limited. The website caches its release lookup for five minutes and falls back to the Releases page on API/network/manifest errors. Monitor release asset availability and API throttling before scaling; do not assume free hosting has an SLA or unlimited bandwidth.

## Create and publish a beta release

1. Choose an unused version such as `0.5.8-beta.1`; update `package.json` and the lockfile with the package manager.
2. Run `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:release`, and `npm run build`.
3. Confirm Windows, macOS, and Linux artifacts are available from the release workflow and inspect the readiness report. Beta builds may be unsigned previews and must be described as such.
4. Push a new matching tag, for example `git tag v0.5.8-beta.1` and `git push origin v0.5.8-beta.1`. Never reuse a tag or overwrite an existing Release.
5. Check the `Release` workflow. It creates a draft, verifies uploaded files, and publishes only after those checks pass. A failed workflow may leave a draft; review and remove or fix it deliberately, never assume it was published.

Beta metadata is named `beta.yml`, `beta-mac.yml`, and `beta-linux.yml` and is uploaded with the release. Stable users exclude prereleases. Beta users opt in from Settings; `electron-updater` uses its beta channel while retaining downgrade protection.

## Publish a stable release

Stable releases are blocked unless Windows Authenticode signing and macOS code signing plus notarization pass. Before creating a stable tag:

1. Set a new stable semantic version in `package.json` and its lockfile.
2. Configure GitHub Actions secrets:
   - `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` for the Windows signing certificate.
   - `MACOS_CERTIFICATE_P12` (base64 encoded), `MACOS_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID` for macOS signing/notarization.
3. Optionally set the repository Actions variable `MINIMUM_SUPPORTED_VERSION` to a valid stable or beta version no newer than the new release. Leave it unset for an optional update. The build validates the version and publishes it as a constrained policy field; it is not free-form remote text.
4. Test the signed and notarized packages on their target operating systems, then push the matching unused tag (for example `v0.5.8`).
5. Verify the Release is public, not a draft or prerelease, and that all assets, checksums, `latest*.yml`, manifest, and signing state are present.

Do not treat a CI artifact as a release. Do not publish a stable release from an unverified or unsigned build.

## Website downloads

The homepage CTA, navigation Download button, footer Download link, and other desktop download CTAs route to `/download`. The page requests the latest non-prerelease GitHub Release, validates the attached manifest and actual release asset URLs, and shows available packages, sizes and checksums by platform/architecture. Linux formats remain manual choices; the page does not choose a package manager format for the visitor. A missing/invalid manifest or unavailable package produces a clear fallback rather than a broken asset link. macOS architecture selection remains manual because browsers do not reliably expose Apple Silicon vs Intel.

The website's server-side `VEYRA_DESKTOP_REPOSITORY` setting may select the GitHub repository (default `Mathew-code01/Veyra`). No manifest URL, download base URL, CDN, platform API, or cloud-storage secret is required.

## Automatic update behavior and limits

- Packaged apps check after startup and every six hours when automatic checks are enabled. Settings offers a manual check and channel/automatic-check controls.
- Updates download only after user consent. Progress and failures are surfaced. Installation requires a user action or previously approved install-on-quit and never bypasses active-session protection.
- A minimum version, when configured, is persisted after a successful update check. A required release blocks starting a new interview and directs the user to Settings > Updates; active sessions are not terminated. Offline users see an honest failure, and no new remote policy can be learned while offline.
- The policy accepts only a version matching the updater metadata's release version and validates that it is no newer than that release. It cannot provide arbitrary commands or scripts. Package installation still depends on platform-native validation; SHA-256 is integrity data, not proof of publisher identity.
- Windows NSIS is the supported Windows automatic update path. Windows portable updates manually. Do not disable `electron-updater` signature verification; unsigned previews cannot offer the same publisher authenticity as signed releases.
- macOS unsigned builds may trigger Gatekeeper and are not notarized production distribution. A stable release is blocked until signing and notarization pass.
- Linux AppImage is the only supported in-app Linux update format. DEB/RPM/archive users update manually or with their distribution tooling.

## Manual installer and update testing

For each package, install on the named operating system, record the application version and architecture, launch it, confirm user data is preserved, and test uninstall behavior. For automatic updates, install an older signed build, publish a newer build on the same channel, verify check/download/progress/signature handling, defer while an interview is active, then approve restart/install and confirm the new version launches. Test offline checks and interrupted downloads. A workflow pass is not an installation or end-to-end update test.

## Troubleshooting

- **No download shown:** Check the GitHub Releases page for a published stable release and `release-manifest.json`; drafts and prereleases are not the website's stable default.
- **Update metadata 404:** Confirm the channel-specific YAML file is attached to the same Release as the package and has the same version/tag.
- **Signature or notarization failure:** Do not publish stable. Check the Actions signing report and certificate secrets.
- **Portable Windows or Linux DEB/RPM:** Use the manual release/package-manager update path.
- **No update available on beta:** Confirm the app is on Beta Channel and the release tag uses `-beta.N`.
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
- No installer was generated or installed in this verification. A prior isolated Windows packaging attempt stalled before producing an installer. No older installed build performed an update. macOS signing/notarization and Linux packaging remain unverified on their target runners.

Review the completed CI run and release workflow before any tag or release approval. A human must test installers on each supported operating system and run same-channel update tests from an older installed build. Do not publish a stable release until signed Windows and signed/notarized macOS artifacts have been verified.
