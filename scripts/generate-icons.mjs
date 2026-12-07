import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";

const source = resolve("build/icon.svg");
const output = resolve("build/icons");
mkdirSync(output, { recursive: true });

const pngSizes = [16, 24, 32, 48, 64, 96, 128, 256, 512, 1024];
for (const size of pngSizes) {
  await sharp(source).resize(size, size).png().toFile(resolve(output, `${size}x${size}.png`));
}
copyFileSync(resolve(output, "1024x1024.png"), resolve(output, "icon.png"));

// Build multi-resolution Windows ICO container (PNG-encoded entries).
const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoImages = icoSizes.map((size) => ({
  size,
  data: readFileSync(resolve(output, `${size}x${size}.png`)),
}));
const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0); // reserved
icoHeader.writeUInt16LE(1, 2); // icon type
icoHeader.writeUInt16LE(icoImages.length, 4);

let offset = 6 + icoImages.length * 16;
const icoEntries = icoImages.map(({ size, data }) => {
  const entry = Buffer.alloc(16);
  entry.writeUInt8(size === 256 ? 0 : size, 0);
  entry.writeUInt8(size === 256 ? 0 : size, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(data.length, 8);
  entry.writeUInt32LE(offset, 12);
  offset += data.length;
  return entry;
});
writeFileSync(
  resolve(output, "icon.ico"),
  Buffer.concat([icoHeader, ...icoEntries, ...icoImages.map((item) => item.data)]),
);

// Build macOS ICNS container with standard PNG icon chunks.
const icnsTypes = [
  ["icp4", 16],
  ["icp5", 32],
  ["icp6", 64],
  ["ic07", 128],
  ["ic08", 256],
  ["ic09", 512],
  ["ic10", 1024],
  ["ic11", 32],
  ["ic12", 64],
  ["ic13", 256],
  ["ic14", 512],
];
const icnsChunks = icnsTypes.map(([type, size]) => {
  const png = readFileSync(resolve(output, `${size}x${size}.png`));
  const chunkHeader = Buffer.alloc(8);
  chunkHeader.write(type, 0, 4, "ascii");
  chunkHeader.writeUInt32BE(8 + png.length, 4);
  return Buffer.concat([chunkHeader, png]);
});
const totalIcnsLength = 8 + icnsChunks.reduce((sum, chunk) => sum + chunk.length, 0);
const icnsHeader = Buffer.alloc(8);
icnsHeader.write("icns", 0, 4, "ascii");
icnsHeader.writeUInt32BE(totalIcnsLength, 4);
writeFileSync(resolve(output, "icon.icns"), Buffer.concat([icnsHeader, ...icnsChunks]));

console.log("Generated VEYRA PNG, multi-size Windows ICO, and macOS ICNS assets in build/icons.");
