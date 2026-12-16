import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  readPngSize,
  validateBmp,
  validateDesktopAssets,
  validateIcns,
  validateIco,
  validatePng,
} from "../../../scripts/lib/desktop-assets.mjs";

const createdRoots: string[] = [];

function png(size: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write("IHDR", 4, 4, "ascii");
  ihdr.writeUInt32BE(size, 8);
  ihdr.writeUInt32BE(size, 12);
  ihdr.writeUInt8(8, 16);
  ihdr.writeUInt8(6, 17);
  return Buffer.concat([signature, ihdr]);
}

function ico(): Buffer {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const images = sizes.map(png);
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + images.length * 16;
  const entries = images.map((image, index) => {
    const entry = Buffer.alloc(16);
    const size = sizes[index];
    entry.writeUInt8(size === 256 ? 0 : size, 0);
    entry.writeUInt8(size === 256 ? 0 : size, 1);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(image.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += image.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...images]);
}

function icns(): Buffer {
  const types: Array<[string, number]> = [
    ["icp4", 16], ["icp5", 32], ["icp6", 64], ["ic07", 128],
    ["ic08", 256], ["ic09", 512], ["ic10", 1024], ["ic11", 32],
    ["ic12", 64], ["ic13", 256], ["ic14", 512],
  ];
  const chunks = types.map(([type, size]) => {
    const payload = png(size);
    const header = Buffer.alloc(8);
    header.write(type, 0, 4, "ascii");
    header.writeUInt32BE(8 + payload.length, 4);
    return Buffer.concat([header, payload]);
  });
  const header = Buffer.alloc(8);
  header.write("icns", 0, 4, "ascii");
  header.writeUInt32BE(8 + chunks.reduce((sum, chunk) => sum + chunk.length, 0), 4);
  return Buffer.concat([header, ...chunks]);
}

function bmp(width: number, height: number): Buffer {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const header = Buffer.alloc(54);
  header.write("BM", 0, 2, "ascii");
  header.writeUInt32LE(54 + rowSize * height, 2);
  header.writeUInt32LE(54, 10);
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(width, 18);
  header.writeInt32LE(height, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(24, 28);
  return Buffer.concat([header, Buffer.alloc(rowSize * height)]);
}

function writeFixtureRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "veyra-assets-"));
  createdRoots.push(root);
  mkdirSync(join(root, "client", "dist", "assets"), { recursive: true });
  mkdirSync(join(root, "build", "icons"), { recursive: true });
  mkdirSync(join(root, "build", "nsis"), { recursive: true });
  writeFileSync(join(root, "client", "dist", "index.html"), "<html></html>");
  writeFileSync(join(root, "client", "dist", "assets", "index.js"), "console.log(1);");
  writeFileSync(join(root, "build", "icons", "icon.png"), png(1024));
  writeFileSync(join(root, "build", "icons", "icon.ico"), ico());
  writeFileSync(join(root, "build", "icons", "icon.icns"), icns());
  writeFileSync(join(root, "build", "license.txt"), "VEYRA");
  writeFileSync(join(root, "build", "nsis", "installerHeader.bmp"), bmp(150, 57));
  writeFileSync(join(root, "build", "nsis", "installerSidebar.bmp"), bmp(164, 314));
  return root;
}

afterEach(() => {
  for (const root of createdRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("desktop asset validation", () => {
  it("reads PNG dimensions and rejects a non-PNG payload", () => {
    expect(readPngSize(png(256))).toEqual({ width: 256, height: 256 });
    expect(readPngSize(Buffer.from("not a png"))).toBeNull();
    expect(validatePng(png(1024), 1024)).toEqual([]);
    expect(validatePng(png(512), 1024)[0]).toContain("must be 1024x1024");
  });

  it("validates a multi-size ICO container", () => {
    expect(validateIco(ico())).toEqual([]);
    const truncated = ico().subarray(0, 40);
    expect(validateIco(truncated).length).toBeGreaterThan(0);
  });

  it("validates an ICNS container with its required chunks", () => {
    expect(validateIcns(icns())).toEqual([]);
    const corrupt = icns();
    corrupt.writeUInt32BE(corrupt.length + 32, 4);
    expect(validateIcns(corrupt).some((error) => error.includes("declares"))).toBe(true);
  });

  it("validates 24-bit NSIS artwork at the configured dimensions", () => {
    expect(validateBmp(bmp(150, 57), { width: 150, height: 57 })).toEqual([]);
    expect(validateBmp(bmp(150, 57), { width: 164, height: 314 })[0]).toContain("must be 164x314");
  });

  it("accepts a complete clean-checkout asset tree", () => {
    const result = validateDesktopAssets(writeFixtureRoot());
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("reports missing icons instead of treating them as optional", () => {
    const root = writeFixtureRoot();
    rmSync(join(root, "build", "icons", "icon.icns"));
    const result = validateDesktopAssets(root);
    expect(result.ok).toBe(false);
    expect(result.errors.map((entry) => entry.path)).toContain("build/icons/icon.icns");
  });
});
