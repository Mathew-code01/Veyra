// ============================================================================
// FILE: shared/utils/version.ts
//
// PURPOSE:
// Small, dependency-free semantic version helpers shared by the desktop
// updater, release tooling and tests. Only the SemVer subset VEYRA actually
// publishes is supported: MAJOR.MINOR.PATCH with an optional prerelease and
// build metadata (`0.5.7`, `0.5.8-beta.1`, `0.6.0-rc.2`).
// ============================================================================

export interface ParsedVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: readonly (string | number)[];
}

const VERSION_PATTERN =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Parses a supported semantic version string. Returns null for anything that
 * cannot be compared safely instead of guessing.
 */
export function parseVersion(value: string | undefined | null): ParsedVersion | null {
  if (typeof value !== "string") return null;
  const match = VERSION_PATTERN.exec(value.trim());
  if (!match) return null;

  const prerelease = match[4]
    ? match[4].split(".").map((identifier) => (/^\d+$/.test(identifier) ? Number(identifier) : identifier))
    : [];

  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
  };
}

export function isValidVersion(value: string | undefined | null): value is string {
  return parseVersion(value) !== null;
}

function comparePrerelease(
  a: ParsedVersion["prerelease"],
  b: ParsedVersion["prerelease"],
): number {
  // A release version has higher precedence than any prerelease of the same
  // MAJOR.MINOR.PATCH.
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return 1;
  if (b.length === 0) return -1;

  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const left = a[index];
    const right = b[index];
    if (left === undefined) return -1;
    if (right === undefined) return 1;

    const leftIsNumber = typeof left === "number";
    const rightIsNumber = typeof right === "number";

    if (leftIsNumber && rightIsNumber) {
      if (left !== right) return left < right ? -1 : 1;
      continue;
    }
    if (leftIsNumber) return -1;
    if (rightIsNumber) return 1;

    const leftText = String(left);
    const rightText = String(right);
    if (leftText !== rightText) return leftText < rightText ? -1 : 1;
  }

  return 0;
}

/**
 * Compares two semantic versions.
 *
 * Returns -1 when `a` is older than `b`, 0 when they are equal and 1 when `a`
 * is newer. Invalid inputs compare as equal so that malformed remote metadata
 * can never force a mandatory update.
 */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return 0;

  if (left.major !== right.major) return left.major < right.major ? -1 : 1;
  if (left.minor !== right.minor) return left.minor < right.minor ? -1 : 1;
  if (left.patch !== right.patch) return left.patch < right.patch ? -1 : 1;

  return comparePrerelease(left.prerelease, right.prerelease);
}

export function isVersionOlderThan(current: string, minimum: string): boolean {
  if (!isValidVersion(current) || !isValidVersion(minimum)) return false;
  return compareVersions(current, minimum) < 0;
}

export function isPrereleaseVersion(value: string): boolean {
  const parsed = parseVersion(value);
  return Boolean(parsed && parsed.prerelease.length > 0);
}
