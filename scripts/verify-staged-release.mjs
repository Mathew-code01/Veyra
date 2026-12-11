import { readFile } from "node:fs/promises";

const [
  releasePath = "dist/github-release.json",
  manifestPath = "dist/release-manifest.json",
  expectedTag,
  expectedReleaseState = "draft",
  expectedManifestState = expectedReleaseState,
] =
  process.argv.slice(2);
if (
  !expectedTag ||
  !["draft", "published"].includes(expectedReleaseState) ||
  !["draft", "published"].includes(expectedManifestState)
) {
  throw new Error("Usage: verify-staged-release.mjs <release.json> <manifest.json> <tag> <draft|published> [draft|published]");
}

const release = JSON.parse(await readFile(releasePath, "utf8"));
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const isDraft = expectedReleaseState === "draft";
const manifestIsDraft = expectedManifestState === "draft";
const isBeta = manifest.channel === "beta";
if (
  release.tag_name !== expectedTag ||
  release.draft !== isDraft ||
  release.prerelease !== isBeta ||
  (isDraft ? release.published_at !== null : !Number.isFinite(Date.parse(release.published_at))) ||
  manifest.tag !== expectedTag ||
  manifest.version !== expectedTag.slice(1) ||
  manifest.channel !== (manifest.version.includes("-beta.") ? "beta" : "stable") ||
  manifest.publicationStatus !== expectedManifestState ||
  (manifestIsDraft ? manifest.publishedAt !== null : !Number.isFinite(Date.parse(manifest.publishedAt)))
) {
  throw new Error(`GitHub Release and manifest do not match the expected ${expectedReleaseState}/${expectedManifestState} state for ${expectedTag}.`);
}

const releaseUrl = new URL(manifest.releaseUrl);
if (
  releaseUrl.protocol !== "https:" ||
  releaseUrl.hostname !== "github.com" ||
  releaseUrl.username ||
  releaseUrl.password ||
  releaseUrl.search ||
  releaseUrl.hash ||
  releaseUrl.pathname !== `/${process.env.GITHUB_REPOSITORY ?? "Mathew-code01/Veyra"}/releases/tag/${encodeURIComponent(expectedTag)}` ||
  manifest.releaseNotes !== manifest.releaseUrl
) {
  throw new Error("Release manifest points to an unexpected GitHub release.");
}

if (!Array.isArray(release.assets)) throw new Error("GitHub Release asset metadata is missing.");
const assets = new Map();
for (const asset of release.assets) {
  if (!asset.name || !asset.browser_download_url || asset.state !== "uploaded" ||
    !Number.isSafeInteger(asset.size) || asset.size <= 0 || assets.has(asset.name)) {
    throw new Error("GitHub Release contains an invalid or duplicate asset.");
  }
  assets.set(asset.name, asset);
}

const requiredFiles = [
  ...manifest.assets.map((asset) => asset.name),
  ...manifest.assets
    .filter((asset) => asset.format === "nsis" || (asset.platform === "macos" && asset.format === "zip"))
    .map((asset) => `${asset.name}.blockmap`),
  `${manifest.channel === "stable" ? "latest" : "beta"}.yml`,
  `${manifest.channel === "stable" ? "latest" : "beta"}-mac.yml`,
  `${manifest.channel === "stable" ? "latest" : "beta"}-linux.yml`,
  "SHA256SUMS.txt",
  "release-manifest.json",
  "RELEASE_READINESS.md",
  "RELEASE_NOTES.md",
];
for (const name of requiredFiles) {
  if (!assets.has(name)) throw new Error(`GitHub Release is missing required asset ${name}.`);
}

const repository = process.env.GITHUB_REPOSITORY ?? "Mathew-code01/Veyra";
const downloadPrefix = `${releaseUrl.origin}/${repository}/releases/download/`;
const draftAssetUrl = (value, name) =>
  value.startsWith(`${downloadPrefix}untagged-`) && value.endsWith(`/${encodeURIComponent(name)}`);

const manifestAsset = assets.get("release-manifest.json");
const expectedManifestUrl = `${downloadPrefix}${encodeURIComponent(expectedTag)}/release-manifest.json`;
if (
  isDraft
    ? manifestAsset.browser_download_url !== expectedManifestUrl &&
      !draftAssetUrl(manifestAsset.browser_download_url, "release-manifest.json")
    : manifestAsset.browser_download_url !== expectedManifestUrl
) {
  throw new Error("The release manifest asset URL does not match the GitHub Release.");
}
for (const asset of manifest.assets) {
  const uploaded = assets.get(asset.name);
  const expectedUrl = `${downloadPrefix}${encodeURIComponent(expectedTag)}/${encodeURIComponent(asset.name)}`;
  const urlMatches = isDraft
    ? uploaded.browser_download_url === expectedUrl ||
      draftAssetUrl(uploaded.browser_download_url, asset.name)
    : uploaded.browser_download_url === expectedUrl && uploaded.browser_download_url === asset.url;
  if (!urlMatches || uploaded.size !== asset.sizeBytes) {
    throw new Error(`Published release asset metadata does not match ${asset.name}.`);
  }
  if (uploaded.digest !== `sha256:${asset.sha256}`) {
    throw new Error("GitHub's uploaded SHA-256 digest does not match " + asset.name + ".");
  }
}

console.log(`Verified ${assets.size} uploaded assets for ${expectedReleaseState} release ${expectedTag} with a ${expectedManifestState} manifest.`);
