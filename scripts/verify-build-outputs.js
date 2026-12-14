#!/usr/bin/env node
/**
 * Fail fast when an artefact required by electron-builder is missing.
 *
 * The first published beta was packaged from a tree where Vite wrote the
 * renderer to `dist/`, while electron-builder only includes `client/dist/`.
 * The installer therefore contained no renderer and could not open a window.
 */
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const required = [
  ["client/dist/index.html", "renderer entry"],
  ["client/dist/assets", "renderer assets"],
  ["dist-electron/desktop/main/index.cjs", "Electron bootstrap"],
  ["dist-electron/desktop/preload/index.js", "preload bridge"],
  ["dist-electron/database/migrations", "database migrations"],
  ["build/icons/icon.ico", "Windows icon"],
  ["build/icons/icon.icns", "macOS icon"],
  ["build/icons/icon.png", "Linux icon"],
  ["build/license.txt", "installer licence"],
];

const missing = required.filter(([path]) => {
  const target = resolve(path);
  return !existsSync(target) || (path.endsWith("/assets") && readdirSync(target).length === 0);
});

if (missing.length > 0) {
  for (const [path, label] of missing) {
    console.error(`[build] Missing ${label}: ${path}`);
  }
  process.exit(1);
}

const migrations = readdirSync(resolve("dist-electron/database/migrations")).filter((file) =>
  file.endsWith(".sql"),
);
if (!migrations.includes("0000_initial.sql")) {
  console.error("[build] Packaged migration set is incomplete.");
  process.exit(1);
}

console.log(`[build] Packaging inputs verified (${migrations.length} migrations).`);
