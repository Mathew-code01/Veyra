# VEYRA Desktop distribution and releases

## Current package matrix

| OS | Architecture | Formats | Update path |
| --- | --- | --- | --- |
| Windows | x64 | NSIS installer, portable EXE | NSIS receives in-app updates; portable is manual |
| macOS | x64, ARM64 | DMG and ZIP per architecture | electron-updater, pending signed public builds |
| Linux | x64 | AppImage, DEB, RPM | AppImage updater where supported; DEB/RPM use the distribution package workflow |

Windows ARM64 and Linux ARM64 are intentionally not advertised: the current dependency and packaging matrix has not been verified for those targets. Flatpak and Snap are not currently built. Linux package dependencies vary by distribution; AppImage may require FUSE 2 on older systems.

Downloads and installation do not require a VEYRA paid account. Users choose local inference, BYOK or eligible cloud services separately. A local model is not downloaded until the user selects it.

## Creating a release

1. Run `npm ci`, `npm run build`, `npm run test:release`, and the relevant platform package build.
2. Set `package.json` and `package-lock.json` to the intended version. The tag must match the package version (for example, `v0.5.7`).
3. Push the reviewed version tag to trigger `.github/workflows/release.yml`. Feature branches and pull requests never publish releases.
4. The workflow checks every required artifact, calculates SHA-256 digests, creates `release-manifest.json`, and publishes those files to GitHub Releases.
5. Verify the release page assets and manifest before announcing the download. Do not publish an untested version merely because the CI job completed.

The manifest is versioned (`schemaVersion: 1`) and lists supported OS, architecture, format, actual release asset URL, file size and SHA-256. Website downloads are rendered only from that manifest. GitHub Releases remains the source of truth and archive.

Stable releases use `vX.Y.Z`; prereleases use a suffix such as `v0.5.8-beta.1`. The updater defaults to stable. Beta selection opts into prerelease releases. To stop a bad release, draft a replacement release or mark the affected release as a prerelease; do not delete old assets used by installed clients. A release cannot be rolled back automatically; publish a higher version with the fix.

## Automatic updates and limitations

The updater checks after launch and every six hours, and can be checked manually in Settings. It does not silently install: the user downloads and chooses **Restart to install**. NSIS is the supported Windows automatic-update installation path; portable Windows packages require a manual download. macOS requires ZIP update metadata alongside the DMG. Linux DEB and RPM users should use their distribution update workflow; AppImage update behavior depends on the publishing metadata and runtime support. Differential updates are best-effort and are not guaranteed to be smaller than a full package.

GitHub Releases metadata and package files use HTTPS. electron-updater verifies package digests from trusted release metadata; SHA-256 in the website manifest is an additional user-visible integrity value, not a replacement for trusted metadata or code signing. Users should install releases only from VEYRA's official repository.

## macOS signing and notarization

Unsigned CI packages are development/preview artifacts and are reported as unsigned in the release manifest. macOS may block first launch. VEYRA does not yet have confirmed Apple Developer credentials, so a successful unsigned build is not a signed public release.

To enable signed and notarized releases:

1. Register for the Apple Developer Program (paid account; not required for Windows/Linux distribution).
2. Create a **Developer ID Application** certificate and export it as a password-protected `.p12`.
3. Create an Apple app-specific password, and record the Apple ID and Team ID.
4. Add GitHub Actions secrets `MACOS_CERTIFICATE_P12`, `MACOS_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID`.
5. Trigger a macOS release build and verify `codesign --verify` and `xcrun stapler validate` results in the attached manifest before calling it notarized.

The workflow can perform this on GitHub-hosted macOS runners; a developer-owned Mac is not required. Direct distribution via Developer ID does not require Mac App Store publication.

## Optional Cloudflare R2 mirror

GitHub Releases works without Cloudflare. To configure an optional mirror later:

1. Create a Cloudflare account and enable R2 if the expected traffic/storage justifies it.
2. Create a private bucket and narrowly scoped credentials limited to that bucket.
3. Set Actions variable `R2_BUCKET` and `R2_ENDPOINT` (the S3-compatible endpoint).
4. Set Actions secrets `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`.
5. Review Cloudflare's current storage, operation, egress, and custom-domain terms before enabling the mirror.

The mirror uploads the same verified release assets after GitHub publication. It does not replace GitHub Releases, and no R2 URL or credential is embedded in the application. For a future custom download domain, change the Website's configured canonical repository or manifest service; keep the app's updater provider stable to avoid rebuilding existing clients just to change Website links.

## Cost and setup checklist

- GitHub Releases and GitHub Actions are the initial free-first route, subject to GitHub's current storage, bandwidth, runner-minute, and repository terms.
- Cloudflare R2 is optional and may incur costs; it is not configured by this repository.
- Apple Developer Program membership and signing credentials are required for a trusted, notarized macOS public release.
- No domain purchase is required for initial GitHub Release downloads.
- Do not add updater tokens, signing credentials, or cloud storage credentials to the desktop bundle or Website environment shipped to clients.
