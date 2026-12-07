import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";

const [manifestPath = "dist/release-manifest.json", directory = "dist"] = process.argv.slice(2);
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const parseVersion = (value) => {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/.exec(value);
  if (!match) return null;
  const parts = match.slice(1).map((part) => (part === undefined ? null : Number(part)));
  return parts.every((part) => part === null || Number.isSafeInteger(part)) ? parts : null;
};
const compareVersions = (left, right) => {
  const leftParts = parseVersion(left);
  const rightParts = parseVersion(right);
  if (!leftParts || !rightParts) throw new Error("Unsupported release version format.");
  for (let index = 0; index < 3; index += 1) {
    if (leftParts[index] !== rightParts[index]) return leftParts[index] - rightParts[index];
  }
  if (leftParts[3] === rightParts[3]) return 0;
  if (leftParts[3] === null) return 1;
  if (rightParts[3] === null) return -1;
  return leftParts[3] - rightParts[3];
};
if (manifest.schemaVersion !== 1 || manifest.product !== "VEYRA" || !Array.isArray(manifest.assets)) {
  throw new Error("Unsupported or invalid release manifest.");
}
if (
  typeof manifest.version !== "string" ||
  !parseVersion(manifest.version) ||
  manifest.tag !== `v${manifest.version}` ||
  manifest.channel !== (manifest.version.includes("-beta.") ? "beta" : "stable") ||
  (manifest.minimumSupportedVersion !== undefined &&
    (!parseVersion(manifest.minimumSupportedVersion) || compareVersions(manifest.minimumSupportedVersion, manifest.version) > 0)) ||
  !["draft", "published"].includes(manifest.publicationStatus) ||
  (manifest.publicationStatus === "draft" && manifest.publishedAt !== null) ||
  (manifest.publicationStatus === "published" &&
    (typeof manifest.publishedAt !== "string" || !Number.isFinite(Date.parse(manifest.publishedAt)))) ||
  !manifest.windows || typeof manifest.windows.signed !== "boolean"
) {
  throw new Error("Release manifest publication metadata is invalid.");
}
const releaseUrl = new URL(manifest.releaseUrl);
const releasePathMatch = /^\/([^/]+)\/([^/]+)\/releases\/tag\/([^/]+)$/.exec(releaseUrl.pathname);
if (
  releaseUrl.protocol !== "https:" ||
  releaseUrl.hostname !== "github.com" ||
  releaseUrl.username ||
  releaseUrl.password ||
  !releasePathMatch ||
  decodeURIComponent(releasePathMatch[3]) !== manifest.tag ||
  manifest.releaseNotes !== manifest.releaseUrl
) {
  throw new Error("Release manifest URL does not identify its GitHub release.");
}
const repositoryPath = `/${releasePathMatch[1]}/${releasePathMatch[2]}`;

for (const asset of manifest.assets) {
  let parsedUrl;
  try {
    parsedUrl = new URL(asset.url);
  } catch {
    throw new Error(`Invalid release asset URL: ${asset.name}`);
  }
  if (
    basename(asset.name) !== asset.name ||
    parsedUrl.protocol !== "https:" ||
    parsedUrl.hostname !== "github.com" ||
    parsedUrl.pathname !== `${repositoryPath}/releases/download/${encodeURIComponent(manifest.tag)}/${encodeURIComponent(asset.name)}` ||
    !Number.isSafeInteger(asset.sizeBytes) ||
    asset.sizeBytes <= 0 ||
    !/^[a-f\d]{64}$/i.test(asset.sha256)
  ) {
    throw new Error(`Unsafe release asset metadata: ${asset.name}`);
  }
  const path = join(directory, asset.name);
  const info = await stat(path);
  if (!info.isFile() || info.size !== asset.sizeBytes) throw new Error(`Release size mismatch: ${asset.name}`);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (hash.digest("hex") !== asset.sha256) throw new Error(`Release SHA-256 mismatch: ${asset.name}`);
  if (asset.format === "nsis" || (asset.platform === "macos" && asset.format === "zip")) {
    const blockmap = await stat(join(directory, `${asset.name}.blockmap`));
    if (!blockmap.isFile() || blockmap.size === 0) {
      throw new Error(`Invalid differential update blockmap: ${asset.name}.blockmap`);
    }
  }
}

const metadataChannel = manifest.channel === "stable" ? "latest" : manifest.channel;
const metadataFiles = [
  [`${metadataChannel}.yml`, manifest.assets.filter((a) => a.platform === "windows" && a.format === "nsis")],
  [`${metadataChannel}-mac.yml`, manifest.assets.filter((a) => a.platform === "macos" && a.format === "zip")],
  [`${metadataChannel}-linux.yml`, manifest.assets.filter((a) => a.platform === "linux" && a.format === "appimage")],
];

for (const [metadataFile, expectedAssets] of metadataFiles) {
  const metadata = await readFile(join(directory, metadataFile), "utf8");
  if (!metadata.includes("sha512:") || !metadata.includes(manifest.version)) {
    throw new Error(`Invalid updater metadata ${metadataFile} for version ${manifest.version}`);
  }
  for (const asset of expectedAssets) {
    if (!metadata.includes(asset.name)) {
      throw new Error(`Updater metadata ${metadataFile} is missing reference to ${asset.name}`);
    }
    if (
      manifest.minimumSupportedVersion &&
      !metadata.includes(`minimumSupportedVersion: ${manifest.minimumSupportedVersion}`)
    ) {
      throw new Error(`Updater metadata ${metadataFile} is missing the minimum supported version policy.`);
    }
  }
}

console.log(`Verified ${manifest.assets.length} release artifact sizes, SHA-256 values, and updater metadata files.`);
