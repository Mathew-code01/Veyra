// scripts/lib/desktop-assets.mjs
//
// Structural validation for the desktop assets electron-builder requires.
//
// `npm run build` used to verify only that icon files existed. On a clean
// checkout they did not exist at all, because `build:icons` ran *after*
// `npm run build` in CI. These checks make the failure explicit and catch
// truncated or malformed containers before packaging starts.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ICNS_PNG_TYPES = new Set(["icp4", "icp5", "icp6", "ic07", "ic08", "ic09", "ic10", "ic11", "ic12", "ic13", "ic14"]);

function readAsset(root, relativePath) {
  const absolutePath = resolve(root, relativePath);
  if (!existsSync(absolutePath)) {
    return { relativePath, error: `missing ${relativePath}` };
  }
  const stats = statSync(absolutePath);
  if (!stats.isFile() || stats.size === 0) {
    return { relativePath, error: `${relativePath} is empty` };
  }
  return { relativePath, buffer: readFileSync(absolutePath), size: stats.size };
}

function hasPngSignature(buffer, offset = 0) {
  return buffer.length >= offset + PNG_SIGNATURE.length && buffer.subarray(offset, offset + PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
}

export function readPngSize(buffer) {
  if (!hasPngSignature(buffer) || buffer.length < 33 || buffer.toString("ascii", 12, 16) !== "IHDR") {
    return null;
  }
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

export function validatePng(buffer, expectedSize) {
  const size = readPngSize(buffer);
  if (!size) return ["is not a valid PNG (missing signature or IHDR)"];
  if (size.width <= 0 || size.height <= 0) return ["has invalid PNG dimensions"];
  if (expectedSize && (size.width !== expectedSize || size.height !== expectedSize)) {
    return [`must be ${expectedSize}x${expectedSize}, found ${size.width}x${size.height}`];
  }
  return [];
}

export function validateIco(buffer) {
  const errors = [];
  if (buffer.length < 6) return ["is too small to be an ICO container"];
  if (buffer.readUInt16LE(0) !== 0) errors.push("ICO reserved field must be 0");
  if (buffer.readUInt16LE(2) !== 1) errors.push("ICO type field must be 1");
  const count = buffer.readUInt16LE(4);
  if (count < 7) errors.push(`ICO must contain at least 7 sizes, found ${count}`);
  if (buffer.length < 6 + count * 16) {
    errors.push("ICO directory is truncated");
    return errors;
  }

  for (let index = 0; index < count; index += 1) {
    const entryOffset = 6 + index * 16;
    const width = buffer.readUInt8(entryOffset) || 256;
    const height = buffer.readUInt8(entryOffset + 1) || 256;
    const byteLength = buffer.readUInt32LE(entryOffset + 8);
    const imageOffset = buffer.readUInt32LE(entryOffset + 12);
    if (width !== height) errors.push(`ICO entry ${index} is not square (${width}x${height})`);
    if (byteLength === 0) errors.push(`ICO entry ${index} has no image data`);
    if (imageOffset + byteLength > buffer.length) errors.push(`ICO entry ${index} points outside the file`);
    if (!hasPngSignature(buffer, imageOffset)) errors.push(`ICO entry ${index} is not a PNG image`);
  }

  const firstImageOffset = buffer.readUInt32LE(6 + 12);
  if (firstImageOffset !== 6 + count * 16) {
    errors.push("ICO image data overlaps the directory or is misaligned");
  }

  return errors;
}

export function validateIcns(buffer) {
  const errors = [];
  if (buffer.length < 8) return ["is too small to be an ICNS container"];
  if (buffer.toString("ascii", 0, 4) !== "icns") errors.push('ICNS magic must be "icns"');
  const declaredLength = buffer.readUInt32BE(4);
  if (declaredLength !== buffer.length) {
    errors.push(`ICNS declares ${declaredLength} bytes but file is ${buffer.length} bytes`);
  }

  let offset = 8;
  const types = new Set();
  let chunks = 0;
  while (offset + 8 <= buffer.length) {
    const type = buffer.toString("ascii", offset, offset + 4);
    const length = buffer.readUInt32BE(offset + 4);
    if (length < 8 || offset + length > buffer.length) {
      errors.push(`ICNS chunk "${type}" has an invalid length (${length})`);
      break;
    }
    types.add(type);
    chunks += 1;
    if (ICNS_PNG_TYPES.has(type) && !hasPngSignature(buffer, offset + 8)) {
      errors.push(`ICNS chunk "${type}" is not a PNG image`);
    }
    offset += length;
  }

  if (offset !== buffer.length) errors.push("ICNS chunk lengths do not add up to the file size");
  if (chunks < 7) errors.push(`ICNS must contain at least 7 image chunks, found ${chunks}`);
  for (const required of ["ic07", "ic08", "ic09", "ic10"]) {
    if (!types.has(required)) errors.push(`ICNS is missing the ${required} representation`);
  }
  return errors;
}

export function validateBmp(buffer, expected) {
  const errors = [];
  if (buffer.length < 54) return ["is too small to be a BMP container"];
  if (buffer.toString("ascii", 0, 2) !== "BM") errors.push('BMP magic must be "BM"');
  const declaredLength = buffer.readUInt32LE(2);
  if (declaredLength !== buffer.length) {
    errors.push(`BMP declares ${declaredLength} bytes but file is ${buffer.length} bytes`);
  }
  const pixelOffset = buffer.readUInt32LE(10);
  const headerLength = buffer.readUInt32LE(14);
  const width = buffer.readInt32LE(18);
  const height = Math.abs(buffer.readInt32LE(22));
  const planes = buffer.readUInt16LE(26);
  const bitsPerPixel = buffer.readUInt16LE(28);
  if (headerLength !== 40) errors.push(`BMP DIB header must be 40 bytes, found ${headerLength}`);
  if (planes !== 1) errors.push("BMP must have exactly one colour plane");
  if (bitsPerPixel !== 24) errors.push(`BMP must be 24-bit, found ${bitsPerPixel}-bit`);
  if (expected && (width !== expected.width || height !== expected.height)) {
    errors.push(`BMP must be ${expected.width}x${expected.height}, found ${width}x${height}`);
  }
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  if (pixelOffset + rowSize * height > buffer.length) errors.push("BMP pixel data is truncated");
  return errors;
}

/**
 * Validate every asset electron-builder references for Windows, macOS and
 * Linux. Returns structured errors; it never writes or deletes files.
 */
export function validateDesktopAssets(root = process.cwd()) {
  const errors = [];
  const details = {};

  const required = [
    { path: "client/dist/index.html", label: "renderer entry" },
    { path: "build/icons/icon.ico", label: "Windows icon", validate: validateIco },
    { path: "build/icons/icon.icns", label: "macOS icon", validate: validateIcns },
    { path: "build/icons/icon.png", label: "Linux icon", validate: (buffer) => validatePng(buffer, 1024) },
    { path: "build/license.txt", label: "installer licence" },
    { path: "build/nsis/installerHeader.bmp", label: "NSIS header artwork", validate: (buffer) => validateBmp(buffer, { width: 150, height: 57 }) },
    { path: "build/nsis/installerSidebar.bmp", label: "NSIS sidebar artwork", validate: (buffer) => validateBmp(buffer, { width: 164, height: 314 }) },
  ];

  for (const asset of required) {
    const result = readAsset(root, asset.path);
    if (result.error) {
      errors.push({ path: asset.path, label: asset.label, messages: [result.error] });
      continue;
    }
    if (asset.validate) {
      const messages = asset.validate(result.buffer);
      if (messages.length > 0) {
        errors.push({ path: asset.path, label: asset.label, messages });
        continue;
      }
    }
    details[asset.path] = result.size;
  }

  const rendererAssetsPath = resolve(root, "client/dist/assets");
  if (!existsSync(rendererAssetsPath) || !statSync(rendererAssetsPath).isDirectory()) {
    errors.push({ path: "client/dist/assets", label: "renderer assets", messages: ["missing client/dist/assets"] });
  } else if (readdirSync(rendererAssetsPath).length === 0) {
    errors.push({ path: "client/dist/assets", label: "renderer assets", messages: ["client/dist/assets is empty"] });
  } else {
    details["client/dist/assets"] = "directory";
  }

  return { ok: errors.length === 0, errors, details };
}
