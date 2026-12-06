import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const names = [
  "Veyra-Setup-0.5.7.exe",
  "Veyra-Portable-0.5.7.exe",
  "Veyra-0.5.7-x64.dmg",
  "Veyra-0.5.7-x64.zip",
  "Veyra-0.5.7-arm64.dmg",
  "Veyra-0.5.7-arm64.zip",
  "Veyra-0.5.7-x64.AppImage",
  "Veyra-0.5.7-x64.deb",
  "Veyra-0.5.7-x64.rpm",
  "Veyra-0.5.7-x64.tar.gz",
];

async function fixture({ version = "0.5.7", includeRpm = true, includeTarGz = true, includeMetadata = true } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "veyra-release-test-"));
  for (const name of names.filter(
    (item) => (includeRpm || !item.endsWith(".rpm")) && (includeTarGz || !item.endsWith(".tar.gz")),
  )) {
    const versionedName = name.replaceAll("0.5.7", version);
    await writeFile(join(directory, versionedName), `fixture:${versionedName}`);
  }
  for (const name of names.filter((item) => item.includes("Setup") || item.endsWith(".zip"))) {
    const versionedName = name.replaceAll("0.5.7", version);
    await writeFile(join(directory, `${versionedName}.blockmap`), "blockmap");
  }
  if (includeMetadata) {
    const metadataChannel = version.includes("-beta.") ? "beta" : "latest";
    await writeFile(join(directory, `${metadataChannel}.yml`), `version: ${version}\nfiles:\n  - url: Veyra-Setup-${version}.exe\nsha512: fixture\n`);
    await writeFile(
      join(directory, `${metadataChannel}-mac.yml`),
      `version: ${version}\nfiles:\n  - url: Veyra-${version}-x64.zip\n  - url: Veyra-${version}-arm64.zip\nsha512: fixture\n`,
    );
    await writeFile(join(directory, `${metadataChannel}-linux.yml`), `version: ${version}\nfiles:\n  - url: Veyra-${version}-x64.AppImage\nsha512: fixture\n`);
  }
  await writeFile(join(directory, "macos-signing-x64.json"), JSON.stringify({ arch: "x64", signed: false, notarized: false }));
  await writeFile(join(directory, "macos-signing-arm64.json"), JSON.stringify({ arch: "arm64", signed: false, notarized: false }));
  await writeFile(join(directory, "windows-signing.json"), JSON.stringify({ signed: false }));
  return directory;
}

test("release manifest includes real sizes, checksums, package metadata, readiness report and URLs", async () => {
  const directory = await fixture();
  try {
    const result = spawnSync(process.execPath, ["scripts/create-release-manifest.mjs", directory, "0.5.7"], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(await readFile(join(directory, "release-manifest.json"), "utf8"));
    assert.equal(manifest.assets.length, 10);
    assert.equal(manifest.channel, "stable");
    assert.equal(manifest.publicationStatus, "published");
    assert.equal(manifest.publishedAt, null);
    assert.equal(manifest.windows.signed, false);
    assert.ok(manifest.assets.every((asset) => asset.sizeBytes > 0 && /^[a-f\d]{64}$/.test(asset.sha256) && asset.url.startsWith("https://github.com/")));
    assert.equal(manifest.macOS.signed, false);
    assert.equal(manifest.macOS.notarized, false);
    const readiness = await readFile(join(directory, "RELEASE_READINESS.md"), "utf8");
    assert.match(readiness, /Verified artifacts: 10/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("release manifest uses the exact GitHub Release URLs and beta updater channel", async () => {
  const directory = await fixture({ version: "0.5.8-beta.1" });
  try {
    const create = spawnSync(process.execPath, ["scripts/create-release-manifest.mjs", directory, "0.5.8-beta.1"], { encoding: "utf8" });
    assert.equal(create.status, 0, create.stderr);
    const manifest = JSON.parse(await readFile(join(directory, "release-manifest.json"), "utf8"));
    assert.equal(manifest.channel, "beta");
    assert.ok(manifest.assets.every((asset) => asset.url.includes("/releases/download/v0.5.8-beta.1/")));
    const verify = spawnSync(process.execPath, ["scripts/verify-release-manifest.mjs", join(directory, "release-manifest.json"), directory], { encoding: "utf8" });
    assert.equal(verify.status, 0, verify.stderr);
    assert.equal(JSON.parse(await readFile(join(directory, "release-manifest.json"), "utf8")).channel, "beta");
    assert.equal((await readFile(join(directory, "RELEASE_READINESS.md"), "utf8")).includes("`beta.yml`"), true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("release manifest refuses unsupported prerelease channels", async () => {
  const directory = await fixture();
  try {
    const result = spawnSync(process.execPath, ["scripts/create-release-manifest.mjs", directory, "0.5.8-rc.1"], { encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Unsupported release version/);
    const unsafeVersion = spawnSync(process.execPath, ["scripts/create-release-manifest.mjs", directory, "9007199254740992.0.0"], { encoding: "utf8" });
    assert.notEqual(unsafeVersion.status, 0);
    assert.match(unsafeVersion.stderr, /safe integers/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("minimum supported version is validated and carried into updater metadata", async () => {
  const directory = await fixture();
  try {
    const env = { ...process.env, MINIMUM_SUPPORTED_VERSION: "0.5.6" };
    const create = spawnSync(process.execPath, ["scripts/create-release-manifest.mjs", directory, "0.5.7"], { encoding: "utf8", env });
    assert.equal(create.status, 0, create.stderr);
    const manifest = JSON.parse(await readFile(join(directory, "release-manifest.json"), "utf8"));
    assert.equal(manifest.minimumSupportedVersion, "0.5.6");
    assert.match(await readFile(join(directory, "latest.yml"), "utf8"), /minimumSupportedVersion: 0\.5\.6/);
    const verify = spawnSync(process.execPath, ["scripts/verify-release-manifest.mjs", join(directory, "release-manifest.json"), directory], { encoding: "utf8" });
    assert.equal(verify.status, 0, verify.stderr);

    const invalid = spawnSync(process.execPath, ["scripts/create-release-manifest.mjs", directory, "0.5.7"], {
      encoding: "utf8",
      env: { ...process.env, MINIMUM_SUPPORTED_VERSION: "0.5.8" },
    });
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /no newer than this release/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("release manifest generation fails when a required artifact or updater metadata is missing", async () => {
  const missingRpm = await fixture({ includeRpm: false });
  try {
    const result = spawnSync(process.execPath, ["scripts/create-release-manifest.mjs", missingRpm, "0.5.7"], { encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Required artifact missing/);
  } finally {
    await rm(missingRpm, { recursive: true, force: true });
  }

  const missingMeta = await fixture({ includeMetadata: false });
  try {
    const result = spawnSync(process.execPath, ["scripts/create-release-manifest.mjs", missingMeta, "0.5.7"], { encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Required electron-updater metadata missing/);
  } finally {
    await rm(missingMeta, { recursive: true, force: true });
  }
});

test("release verifier detects altered bytes and untrusted URLs", async () => {
  const directory = await fixture();
  try {
    const create = spawnSync(process.execPath, ["scripts/create-release-manifest.mjs", directory, "0.5.7"], { encoding: "utf8" });
    assert.equal(create.status, 0, create.stderr);
    const manifestPath = join(directory, "release-manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    const valid = spawnSync(process.execPath, ["scripts/verify-release-manifest.mjs", manifestPath, directory], { encoding: "utf8" });
    assert.equal(valid.status, 0, valid.stderr);

    manifest.assets[0].url = "https://downloads.example.invalid/installer.exe";
    await writeFile(manifestPath, JSON.stringify(manifest));
    const untrusted = spawnSync(process.execPath, ["scripts/verify-release-manifest.mjs", manifestPath, directory], { encoding: "utf8" });
    assert.notEqual(untrusted.status, 0);
    assert.match(untrusted.stderr, /Unsafe release asset metadata/);

    manifest.assets[0].url = `https://github.com/Mathew-code01/Veyra/releases/download/${manifest.tag}/${encodeURIComponent(manifest.assets[0].name)}`;
    await writeFile(manifestPath, JSON.stringify(manifest));
    await writeFile(join(directory, manifest.assets[0].name), "modified after checksum");
    const invalid = spawnSync(process.execPath, ["scripts/verify-release-manifest.mjs", manifestPath, directory], { encoding: "utf8" });
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /mismatch/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
