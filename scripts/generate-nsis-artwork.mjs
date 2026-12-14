#!/usr/bin/env node
/**
 * Generate the NSIS wizard artwork from the authoritative brand mark.
 *
 * electron-builder falls back to generic artwork when no BMP is supplied, so
 * the Windows installer showed no VEYRA identity even though the executable
 * and shortcuts used the new icon. NSIS only accepts 24-bit BMP files here.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";

const OUTPUT_DIRECTORY = resolve("build", "nsis");
const ICON_SOURCE = resolve("build", "icon.svg");

function encodeBmp({ data, width, height }) {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const pixels = Buffer.alloc(rowSize * height);

  for (let y = 0; y < height; y += 1) {
    const sourceRow = (height - 1 - y) * width * 3;
    for (let x = 0; x < width; x += 1) {
      const source = sourceRow + x * 3;
      const target = y * rowSize + x * 3;
      pixels[target] = data[source + 2];
      pixels[target + 1] = data[source + 1];
      pixels[target + 2] = data[source];
    }
  }

  const header = Buffer.alloc(54);
  header.write("BM", 0, 2, "ascii");
  header.writeUInt32LE(54 + pixels.length, 2);
  header.writeUInt32LE(54, 10);
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(width, 18);
  header.writeInt32LE(height, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(24, 28);
  header.writeUInt32LE(pixels.length, 34);
  header.writeInt32LE(2835, 38);
  header.writeInt32LE(2835, 42);

  return Buffer.concat([header, pixels]);
}

async function writeArtwork({ width, height, iconSize, background, file }) {
  const mark = await sharp(ICON_SOURCE)
    .resize(iconSize, iconSize, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

  const { data } = await sharp({
    create: { width, height, channels: 3, background },
  })
    .composite([
      {
        input: mark,
        left: Math.round((width - iconSize) / 2),
        top: Math.round((height - iconSize) / 2),
      },
    ])
    .raw()
    .toBuffer({ resolveWithObject: true });

  const target = resolve(OUTPUT_DIRECTORY, file);
  writeFileSync(target, encodeBmp({ data, width, height }));
  console.log(`Generated ${file} (${width}x${height})`);
}

mkdirSync(OUTPUT_DIRECTORY, { recursive: true });

// NSIS MUI2 header image and welcome/finish sidebar.
await writeArtwork({
  width: 150,
  height: 57,
  iconSize: 42,
  background: "#FBFAFF",
  file: "installerHeader.bmp",
});

await writeArtwork({
  width: 164,
  height: 314,
  iconSize: 104,
  background: "#FFFFFF",
  file: "installerSidebar.bmp",
});
