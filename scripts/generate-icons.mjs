import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";

const source = resolve("build/icon.svg");
const output = resolve("build/icons");
mkdirSync(output, { recursive: true });

for (const size of [16, 24, 32, 48, 64, 96, 128, 256, 512, 1024]) {
  await sharp(source).resize(size, size).png().toFile(resolve(output, `${size}x${size}.png`));
}
copyFileSync(resolve(output, "1024x1024.png"), resolve(output, "icon.png"));

const png = readFileSync(resolve(output, "256x256.png"));
const header = Buffer.alloc(22);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);
header.writeUInt8(0, 6); // 0 encodes a 256 px dimension in ICO.
header.writeUInt8(0, 7);
header.writeUInt8(0, 8);
header.writeUInt8(0, 9);
header.writeUInt16LE(1, 10);
header.writeUInt16LE(32, 12);
header.writeUInt32LE(png.length, 14);
header.writeUInt32LE(22, 18);
writeFileSync(resolve(output, "icon.ico"), Buffer.concat([header, png]));

// Electron Builder accepts PNG for macOS and creates its ICNS packaging input.
console.log("Generated VEYRA PNG and Windows ICO assets in build/icons.");
