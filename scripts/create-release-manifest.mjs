import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

const directory = process.argv[2] ?? "dist";
const version = process.argv[3] ?? JSON.parse(await readFile("package.json", "utf8")).version;
const owner = process.env.GITHUB_REPOSITORY ?? "Mathew-code01/Veyra";
const tag = `v${version}`;
const assets = [];
const files = await readdir(directory);
async function sha256(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function classify(name) {
  const lower = name.toLowerCase();
  const platform = lower.includes(".exe") ? "windows" : lower.includes(".dmg") || lower.endsWith(".zip") ? "macos" : lower.includes(".appimage") || lower.endsWith(".deb") || lower.endsWith(".rpm") ? "linux" : null;
  if (!platform) return null;
  const arch = /arm64|aarch64/i.test(name) ? "arm64" : "x64";
  const format = lower.endsWith(".exe") ? (lower.includes("portable") ? "portable" : "nsis") : lower.endsWith(".dmg") ? "dmg" : lower.endsWith(".zip") ? "zip" : lower.endsWith(".appimage") ? "appimage" : lower.endsWith(".deb") ? "deb" : "rpm";
  return { platform, arch, format };
}

for (const name of files) {
  const classification = classify(name);
  if (!classification) continue;
  const path = join(directory, name);
  const info = await stat(path);
  if (!info.isFile() || info.size === 0) throw new Error(`Invalid release asset: ${name}`);
  const hash = await sha256(path);
  assets.push({ ...classification, name: basename(name), url: `https://github.com/${owner}/releases/download/${tag}/${encodeURIComponent(name)}`, sizeBytes: info.size, sha256: hash });
}

const required = [
  ["windows", "x64", "nsis"], ["windows", "x64", "portable"],
  ["macos", "x64", "dmg"], ["macos", "x64", "zip"],
  ["macos", "arm64", "dmg"], ["macos", "arm64", "zip"],
  ["linux", "x64", "appimage"], ["linux", "x64", "deb"], ["linux", "x64", "rpm"],
];
for (const [platform, arch, format] of required) {
  const asset = assets.find((item) => item.platform === platform && item.arch === arch && item.format === format);
  if (asset && !asset.name.includes(version)) throw new Error(`Artifact version mismatch: ${asset.name} does not contain ${version}`);
}
for (const [platform, arch, format] of required) {
  if (!assets.some((asset) => asset.platform === platform && asset.arch === arch && asset.format === format)) {
    throw new Error(`Required artifact missing: ${platform}/${arch}/${format}`);
  }
}
const updaterMetadata = new Map([
  ["latest.yml", assets.filter((asset) => asset.platform === "windows" && asset.format === "nsis")],
  ["latest-mac.yml", assets.filter((asset) => asset.platform === "macos" && asset.format === "zip")],
  ["latest-linux.yml", assets.filter((asset) => asset.platform === "linux" && asset.format === "appimage")],
]);
for (const [metadataFile, metadataAssets] of updaterMetadata) {
  try {
    const metadata = await readFile(join(directory, metadataFile), "utf8");
    if (!metadata.trim() || !metadata.includes("sha512:")) throw new Error(`Updater metadata is invalid: ${metadataFile}`);
    for (const asset of metadataAssets) {
      if (!metadata.includes(asset.name)) throw new Error(`${metadataFile} does not reference ${asset.name}`);
    }
  } catch (error) {
    throw new Error(`Required electron-updater metadata missing or invalid: ${metadataFile}`, { cause: error });
  }
}

const signingResults = await Promise.all(["x64", "arm64"].map(async (arch) => {
  try { return JSON.parse(await readFile(join(directory, `macos-signing-${arch}.json`), "utf8")); }
  catch { return { arch, signed: false, notarized: false }; }
}));
const manifest = {
  schemaVersion: 1,
  product: "VEYRA",
  version,
  channel: tag.includes("-") ? "beta" : "stable",
  tag,
  releaseUrl: `https://github.com/${owner}/releases/tag/${tag}`,
  releaseNotes: `https://github.com/${owner}/releases/tag/${tag}`,
  macOS: { signed: signingResults.every((result) => result.signed), notarized: signingResults.every((result) => result.notarized), architectures: signingResults },
  assets,
};
await writeFile(join(directory, "release-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
const sums = await Promise.all(assets.map(async (asset) => `${asset.sha256}  ${asset.name}`));
await writeFile(join(directory, "SHA256SUMS.txt"), `${sums.join("\n")}\n`);
console.log(`Validated ${assets.length} artifacts for ${tag}; wrote release-manifest.json and SHA256SUMS.txt.`);
