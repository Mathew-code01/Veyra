# Desktop Release Process

The GitHub-only release, updater, signing, website, and manual testing procedures are documented in [release-distribution.md](./release-distribution.md).

## Release controls

- Release workflow trigger: a new `vX.Y.Z` stable tag or `vX.Y.Z-beta.N` beta tag that exactly matches `package.json`.
- No arbitrary branch push publishes a Release. The workflow stages assets as a draft, verifies them, then publishes.
- Existing GitHub Releases are not overwritten. Use a new version/tag for fixes.
- Stable publishing requires signed Windows installers and signed/notarized macOS packages. Beta builds may be unsigned previews and must be labeled accordingly.
- Keep previous stable releases available for installed clients and differential updates.

## Before tagging

Run `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:release`, and `npm run build`. Review the version, release notes, generated artifact names, checksums, updater metadata, signing status, and workflow permissions. A CI artifact or workflow pass does not prove that an installer launches or an update installs.

Do not create a public production tag until signing credentials are configured and the founder has approved the release.
