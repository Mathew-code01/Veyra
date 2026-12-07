import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

const directory = process.argv[2] ?? "dist";
const version = process.argv[3] ?? JSON.parse(await readFile("package.json", "utf8")).version;
const owner = process.env.GITHUB_REPOSITORY ?? "Mathew-code01/Veyra";
const tag = `v${version}`;
if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(owner) || owner.includes("..")) {
  throw new Error(`Invalid GitHub repository: ${owner}`);
}
if (!/^\d+\.\d+\.\d+(?:-beta\.\d+)?$/.test(version)) {
  throw new Error(`Unsupported release version: ${version}. Use X.Y.Z or X.Y.Z-beta.N.`);
}
const channel = version.includes("-beta.") ? "beta" : "stable";
const minimumSupportedVersion = process.env.MINIMUM_SUPPORTED_VERSION?.trim() || null;
const parseVersion = (value) => {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/.exec(value);
  if (!match) return null;
  const parts = match.slice(1).map((part) => (part === undefined ? null : Number(part)));
  return parts.every((part) => part === null || Number.isSafeInteger(part)) ? parts : null;
};
const compareVersions = (left, right) => {
  const leftParts = parseVersion(left);
  const rightParts = parseVersion(right);
  if (!leftParts || !rightParts) throw new Error("Unsupported minimum version format.");
  for (let index = 0; index < 3; index += 1) {
    if (leftParts[index] !== rightParts[index]) return leftParts[index] - rightParts[index];
  }
  if (leftParts[3] === rightParts[3]) return 0;
  if (leftParts[3] === null) return 1;
  if (rightParts[3] === null) return -1;
  return leftParts[3] - rightParts[3];
};
if (minimumSupportedVersion !== null) {
  if (
    !parseVersion(minimumSupportedVersion) ||
    compareVersions(minimumSupportedVersion, version) > 0
  ) {
    throw new Error("MINIMUM_SUPPORTED_VERSION must be a supported release version no newer than this release.");
  }
}
if (!parseVersion(version)) {
  throw new Error(`Unsupported release version: ${version}. Version components must be safe integers.`);
}
const assets = [];
const files = await readdir(directory);

async function sha256(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function classify(name) {
  const lower = name.toLowerCase();
  const isLinuxArchive = lower.endsWith(".tar.gz");
  const isWindowsPortableZip = lower.includes("windows-portable") && lower.endsWith(".zip");
  const platform = lower.endsWith(".exe")
    ? "windows"
    : isWindowsPortableZip
      ? "windows"
      : lower.endsWith(".dmg") || lower.endsWith(".zip")
      ? "macos"
      : lower.endsWith(".appimage") || lower.endsWith(".deb") || lower.endsWith(".rpm") || isLinuxArchive
        ? "linux"
        : null;
  if (!platform) return null;
  const arch = /arm64|aarch64/i.test(name) ? "arm64" : "x64";
  if (platform !== "macos" && arch !== "x64") {
    throw new Error(`Unsupported architecture for release artifact: ${name}`);
  }
  const format = lower.endsWith(".exe")
    ? lower.includes("portable")
      ? "portable"
      : "nsis"
    : lower.endsWith(".dmg")
      ? "dmg"
      : isWindowsPortableZip
        ? "portable-zip"
      : lower.endsWith(".zip")
        ? "zip"
        : lower.endsWith(".appimage")
          ? "appimage"
          : lower.endsWith(".deb")
            ? "deb"
            : lower.endsWith(".rpm")
              ? "rpm"
              : "tar.gz";
  return { platform, arch, format };
}

for (const name of files.sort()) {
  const classification = classify(name);
  if (!classification) continue;
  const path = join(directory, name);
  const info = await stat(path);
  if (!info.isFile() || info.size === 0) throw new Error(`Invalid release asset: ${name}`);
  const hash = await sha256(path);
  assets.push({
    ...classification,
    name: basename(name),
    url: `https://github.com/${owner}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`,
    sizeBytes: info.size,
    sha256: hash,
  });
}

const required = [
  ["windows", "x64", "nsis"],
  ["windows", "x64", "portable"],
  ["windows", "x64", "portable-zip"],
  ["macos", "x64", "dmg"],
  ["macos", "x64", "zip"],
  ["macos", "arm64", "dmg"],
  ["macos", "arm64", "zip"],
  ["linux", "x64", "appimage"],
  ["linux", "x64", "deb"],
  ["linux", "x64", "rpm"],
  ["linux", "x64", "tar.gz"],
];

for (const [platform, arch, format] of required) {
  const asset = assets.find((item) => item.platform === platform && item.arch === arch && item.format === format);
  if (asset && !asset.name.includes(version)) {
    throw new Error(`Artifact version mismatch: ${asset.name} does not contain ${version}`);
  }
}

for (const [platform, arch, format] of required) {
  if (!assets.some((asset) => asset.platform === platform && asset.arch === arch && asset.format === format)) {
    throw new Error(`Required artifact missing: ${platform}/${arch}/${format}`);
  }
}
const assetKeys = assets.map((asset) => `${asset.platform}/${asset.arch}/${asset.format}`);
if (new Set(assetKeys).size !== assetKeys.length) {
  throw new Error("Duplicate platform, architecture, and format artifacts were generated.");
}

const metadataChannel = channel === "stable" ? "latest" : channel;
const updaterMetadata = new Map([
  [`${metadataChannel}.yml`, assets.filter((asset) => asset.platform === "windows" && asset.format === "nsis")],
  [`${metadataChannel}-mac.yml`, assets.filter((asset) => asset.platform === "macos" && asset.format === "zip")],
  [`${metadataChannel}-linux.yml`, assets.filter((asset) => asset.platform === "linux" && asset.format === "appimage")],
]);

for (const [metadataFile, metadataAssets] of updaterMetadata) {
  try {
    const metadata = await readFile(join(directory, metadataFile), "utf8");
    if (!metadata.trim() || !metadata.includes("sha512:")) {
      throw new Error(`Updater metadata is invalid: ${metadataFile}`);
    }
    const policyMetadata = metadata.replace(/^minimumSupportedVersion:.*\r?\n?/m, "").trimEnd();
    await writeFile(
      join(directory, metadataFile),
      `${policyMetadata}${minimumSupportedVersion ? `\nminimumSupportedVersion: ${minimumSupportedVersion}` : ""}\n`,
    );
    if (!metadata.includes(version)) {
      throw new Error(`${metadataFile} does not reference version ${version}`);
    }
    for (const asset of metadataAssets) {
      if (!metadata.includes(asset.name)) throw new Error(`${metadataFile} does not reference ${asset.name}`);
    }
  } catch (error) {
    throw new Error(`Required electron-updater metadata missing or invalid: ${metadataFile}`, { cause: error });
  }
}

const blockmaps = [];
for (const asset of assets.filter((item) => item.format === "nsis" || (item.platform === "macos" && item.format === "zip"))) {
  const blockmapName = `${asset.name}.blockmap`;
  const blockmapPath = join(directory, blockmapName);
  if (!existsSync(blockmapPath)) throw new Error(`Required differential update blockmap missing: ${blockmapName}`);
  const info = await stat(blockmapPath);
  if (!info.isFile() || info.size === 0) throw new Error(`Invalid differential update blockmap: ${blockmapName}`);
  blockmaps.push(blockmapName);
}

const signingResults = await Promise.all(
  ["x64", "arm64"].map(async (arch) => {
    try {
      return JSON.parse(await readFile(join(directory, `macos-signing-${arch}.json`), "utf8"));
    } catch {
      return { arch, signed: false, notarized: false };
    }
  }),
);
const windowsSigning = JSON.parse(await readFile(join(directory, "windows-signing.json"), "utf8"));
if (typeof windowsSigning.signed !== "boolean") {
  throw new Error("Windows signing report is invalid.");
}

const manifest = {
  schemaVersion: 1,
  product: "VEYRA",
  version,
  channel,
  tag,
  publicationStatus: "draft",
  publishedAt: null,
  ...(minimumSupportedVersion ? { minimumSupportedVersion } : {}),
  releaseUrl: `https://github.com/${owner}/releases/tag/${tag}`,
  releaseNotes: `https://github.com/${owner}/releases/tag/${tag}`,
  windows: { signed: windowsSigning.signed },
  macOS: {
    signed: signingResults.every((result) => result.signed),
    notarized: signingResults.every((result) => result.notarized),
    architectures: signingResults,
  },
  assets,
};

await writeFile(join(directory, "release-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
const sums = assets.map((asset) => `${asset.sha256}  ${asset.name}`);
await writeFile(join(directory, "SHA256SUMS.txt"), `${sums.join("\n")}\n`);

const readinessLines = [
  `# VEYRA Release Readiness Report (${tag})`,
  "",
  `- Product: VEYRA`,
  `- Version: \`${version}\``,
  `- Channel: \`${manifest.channel}\``,
  `- Publication status: ${channel === "beta" ? "draft; Early Access prerelease publication follows uploaded-asset verification" : "draft; stable release approval required"}`,
  `- Verified artifacts: ${assets.length}`,
  `- Differential blockmaps detected: ${blockmaps.length}`,
  `- macOS signed: ${manifest.macOS.signed}`,
  `- macOS notarized: ${manifest.macOS.notarized}`,
  `- Windows code-signed: ${manifest.windows.signed}`,
  `- Minimum supported version: ${manifest.minimumSupportedVersion ?? "none (all versions may continue)"}`,
  `- Updater metadata verified: ${[...updaterMetadata.keys()].map((name) => `\`${name}\``).join(", ")}`,
  "",
  "| Platform | Arch | Format | Filename | Size (bytes) | SHA-256 |",
  "| --- | --- | --- | --- | ---: | --- |",
  ...assets.map((a) => `| ${a.platform} | ${a.arch} | ${a.format} | \`${a.name}\` | ${a.sizeBytes} | \`${a.sha256.slice(0, 16)}…\` |`),
  "",
];
await writeFile(join(directory, "RELEASE_READINESS.md"), `${readinessLines.join("\n")}`);

console.log(`Validated ${assets.length} artifacts for ${tag}; wrote release-manifest.json, SHA256SUMS.txt, and RELEASE_READINESS.md.`);
