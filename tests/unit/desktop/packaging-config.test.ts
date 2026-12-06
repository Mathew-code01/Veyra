import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../../..");

describe("desktop packaging & brand configuration", () => {
  it("configures package.json metadata and repository for electron-updater", () => {
    const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
    expect(pkg.name).toBe("veyra");
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(pkg.repository?.url).toContain("github.com/Mathew-code01/Veyra");
    expect(pkg.dependencies?.["electron-updater"]).toBeTruthy();
  });

  it("configures cross-platform targets, icons, and user-data preservation in electron-builder.yml", () => {
    const config = readFileSync(resolve(root, "electron-builder.yml"), "utf8");
    expect(config).toContain("appId: com.veyra.desktop");
    expect(config).toContain("productName: VEYRA");
    expect(config).toContain("deleteAppDataOnUninstall: false");
    expect(config).toContain("icon: build/icons/icon.ico");
    expect(config).toContain("icon: build/icons/icon.icns");
    expect(config).toContain("target: nsis");
    expect(config).toContain("target: portable");
    expect(config).toContain("target: dmg");
    expect(config).toContain("target: zip");
    expect(config).toContain("target: AppImage");
    expect(config).toContain("target: deb");
    expect(config).toContain("target: rpm");
    expect(config).toContain("target: tar.gz");
  });

  it("has generated valid brand ICO, ICNS, and PNG icon assets", () => {
    const ico = readFileSync(resolve(root, "build/icons/icon.ico"));
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBeGreaterThanOrEqual(5);

    const icns = readFileSync(resolve(root, "build/icons/icon.icns"));
    expect(icns.subarray(0, 4).toString("ascii")).toBe("icns");
    expect(icns.readUInt32BE(4)).toBe(icns.length);

    expect(existsSync(resolve(root, "build/icons/icon.png"))).toBe(true);
    expect(existsSync(resolve(root, "build/icons/512x512.png"))).toBe(true);
    expect(existsSync(resolve(root, "build/icons/256x256.png"))).toBe(true);
  });
});
