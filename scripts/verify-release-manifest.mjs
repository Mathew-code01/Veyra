import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";

const [manifestPath = "dist/release-manifest.json", directory = "dist"] = process.argv.slice(2);
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
if (manifest.schemaVersion !== 1 || manifest.product !== "VEYRA" || !Array.isArray(manifest.assets)) throw new Error("Unsupported or invalid release manifest.");

for (const asset of manifest.assets) {
  if (basename(asset.name) !== asset.name || !/^https:\/\/github\.com\//.test(asset.url) || !asset.url.endsWith(encodeURIComponent(asset.name))) {
    throw new Error(`Unsafe release asset metadata: ${asset.name}`);
  }
  const path = join(directory, asset.name);
  const info = await stat(path);
  if (!info.isFile() || info.size !== asset.sizeBytes) throw new Error(`Release size mismatch: ${asset.name}`);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (hash.digest("hex") !== asset.sha256) throw new Error(`Release SHA-256 mismatch: ${asset.name}`);
}

console.log(`Verified ${manifest.assets.length} release artifact sizes and SHA-256 values.`);
