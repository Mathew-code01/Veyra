import { readFile, writeFile } from "node:fs/promises";

const [manifestPath = "dist/release-manifest.json", publishedAt] = process.argv.slice(2);
if (!publishedAt || !Number.isFinite(Date.parse(publishedAt)) || !publishedAt.endsWith("Z")) {
  throw new Error("Provide the confirmed publication time as a UTC ISO-8601 timestamp.");
}

const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
if (
  manifest.publicationStatus !== "draft" ||
  manifest.publishedAt !== null ||
  typeof manifest.version !== "string" ||
  !/^\d+\.\d+\.\d+(?:-beta\.\d+)?$/.test(manifest.version) ||
  manifest.tag !== `v${manifest.version}` ||
  manifest.channel !== (manifest.version.includes("-beta.") ? "beta" : "stable")
) {
  throw new Error("Only a matching draft release manifest can be marked as published.");
}

manifest.publicationStatus = "published";
manifest.publishedAt = publishedAt;
await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Marked ${manifest.tag} as published at ${publishedAt}.`);
