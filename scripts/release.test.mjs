import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const names = [
  "Veyra-Setup-0.5.7.exe", "Veyra-Portable-0.5.7.exe",
  "Veyra-0.5.7-x64.dmg", "Veyra-0.5.7-x64.zip", "Veyra-0.5.7-arm64.dmg", "Veyra-0.5.7-arm64.zip",
  "Veyra-0.5.7-x64.AppImage", "Veyra-0.5.7-x64.deb", "Veyra-0.5.7-x64.rpm",
];

async function fixture(includeRpm = true) {
  const directory = await mkdtemp(join(tmpdir(), "veyra-release-test-"));
  for (const name of names.filter((item) => includeRpm || !item.endsWith(".rpm"))) await writeFile(join(directory, name), `fixture:${name}`);
  await writeFile(join(directory, "latest.yml"), "files:\n  - Veyra-Setup-0.5.7.exe\nsha512: fixture\n");
  await writeFile(join(directory, "latest-mac.yml"), "files:\n  - Veyra-0.5.7-x64.zip\n  - Veyra-0.5.7-arm64.zip\nsha512: fixture\n");
  await writeFile(join(directory, "latest-linux.yml"), "files:\n  - Veyra-0.5.7-x64.AppImage\nsha512: fixture\n");
  await writeFile(join(directory, "macos-signing-x64.json"), JSON.stringify({ arch: "x64", signed: false, notarized: false }));
  await writeFile(join(directory, "macos-signing-arm64.json"), JSON.stringify({ arch: "arm64", signed: false, notarized: false }));
  return directory;
}

test("release manifest includes real sizes, checksums, package metadata and URLs", async () => {
  const directory = await fixture();
  try {
    const result = spawnSync(process.execPath, ["scripts/create-release-manifest.mjs", directory, "0.5.7"], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(await readFile(join(directory, "release-manifest.json"), "utf8"));
    assert.equal(manifest.assets.length, 9);
    assert.ok(manifest.assets.every((asset) => asset.sizeBytes > 0 && /^[a-f\d]{64}$/.test(asset.sha256) && asset.url.startsWith("https://github.com/")));
    assert.equal(manifest.macOS.signed, false);
    assert.equal(manifest.macOS.notarized, false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("release manifest generation fails when a required artifact is missing", async () => {
  const directory = await fixture(false);
  try {
    const result = spawnSync(process.execPath, ["scripts/create-release-manifest.mjs", directory, "0.5.7"], { encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Required artifact missing/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("release verifier detects altered bytes and matching SHA-256 values", async () => {
  const directory = await fixture();
  try {
    const create = spawnSync(process.execPath, ["scripts/create-release-manifest.mjs", directory, "0.5.7"], { encoding: "utf8" });
    assert.equal(create.status, 0, create.stderr);
    const manifestPath = join(directory, "release-manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    const valid = spawnSync(process.execPath, ["scripts/verify-release-manifest.mjs", manifestPath, directory], { encoding: "utf8" });
    assert.equal(valid.status, 0, valid.stderr);
    await writeFile(join(directory, manifest.assets[0].name), "modified after checksum");
    const invalid = spawnSync(process.execPath, ["scripts/verify-release-manifest.mjs", manifestPath, directory], { encoding: "utf8" });
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /mismatch/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
