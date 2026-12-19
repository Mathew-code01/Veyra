import { describe, expect, it } from "vitest";

import {
  compareVersions,
  isPrereleaseVersion,
  isValidVersion,
  isVersionOlderThan,
  parseVersion,
} from "@shared/utils/version";

describe("shared/utils/version", () => {
  it("parses supported versions and rejects malformed input", () => {
    expect(parseVersion("0.5.8")).toEqual({
      major: 0,
      minor: 5,
      patch: 8,
      prerelease: [],
    });
    expect(parseVersion("v0.5.8-beta.2")?.prerelease).toEqual(["beta", 2]);
    expect(parseVersion("not-a-version")).toBeNull();
    expect(parseVersion(undefined)).toBeNull();
    expect(parseVersion(null)).toBeNull();
  });

  it("validates version strings", () => {
    expect(isValidVersion("1.2.3")).toBe(true);
    expect(isValidVersion("1.2")).toBe(false);
    expect(isValidVersion("")).toBe(false);
  });

  it("orders stable and prerelease versions by SemVer precedence", () => {
    expect(compareVersions("0.5.7", "0.5.8")).toBe(-1);
    expect(compareVersions("0.5.8", "0.5.8")).toBe(0);
    expect(compareVersions("0.6.0", "0.5.8-beta.2")).toBe(1);
    expect(compareVersions("0.5.8-beta.1", "0.5.8")).toBe(-1);
    expect(compareVersions("0.5.8-beta.2", "0.5.8-beta.10")).toBe(-1);
    expect(compareVersions("0.5.8-alpha", "0.5.8-beta")).toBe(-1);
    expect(compareVersions("0.5.8-beta.2", "0.5.8-beta.2")).toBe(0);
  });

  it("treats invalid inputs as non-ordering so bad metadata cannot force updates", () => {
    expect(compareVersions("garbage", "0.5.8")).toBe(0);
    expect(isVersionOlderThan("garbage", "0.5.8")).toBe(false);
    expect(isVersionOlderThan("0.5.7", "0.5.8")).toBe(true);
    expect(isVersionOlderThan("0.5.8", "0.5.8")).toBe(false);
  });

  it("detects prerelease identifiers", () => {
    expect(isPrereleaseVersion("0.5.8-beta.2")).toBe(true);
    expect(isPrereleaseVersion("0.5.8")).toBe(false);
    expect(isPrereleaseVersion("invalid")).toBe(false);
  });
});
