import Store from "electron-store";

const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/;

interface UpdatePolicyStore {
  get<T>(key: string, fallback: T): T;
}

export function isSupportedReleaseVersion(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const parts = VERSION_PATTERN.exec(value);
  return parts !== null &&
    parts.slice(1).filter((part) => part !== undefined).every((part) => Number.isSafeInteger(Number(part)));
}

export function compareReleaseVersions(left: string, right: string): number {
  const leftParts = VERSION_PATTERN.exec(left);
  const rightParts = VERSION_PATTERN.exec(right);
  if (!leftParts || !rightParts) throw new Error("Cannot compare unsupported release versions.");

  for (let index = 1; index <= 3; index += 1) {
    const difference = Number(leftParts[index]) - Number(rightParts[index]);
    if (difference !== 0) return Math.sign(difference);
  }

  const leftBeta = leftParts[4];
  const rightBeta = rightParts[4];
  if (leftBeta === undefined && rightBeta === undefined) return 0;
  if (leftBeta === undefined) return 1;
  if (rightBeta === undefined) return -1;
  return Math.sign(Number(leftBeta) - Number(rightBeta));
}

export function getMinimumSupportedVersion(): string | undefined {
  const store = new Store<{ minimumSupportedVersion: string | null }>({
    name: "updater-settings",
  }) as unknown as UpdatePolicyStore;
  const version = store.get("minimumSupportedVersion", null);
  return isSupportedReleaseVersion(version) ? version : undefined;
}

export function isBelowMinimumSupportedVersion(
  currentVersion: string,
  minimumVersion = getMinimumSupportedVersion(),
): boolean {
  return minimumVersion !== undefined &&
    isSupportedReleaseVersion(currentVersion) &&
    compareReleaseVersions(currentVersion, minimumVersion) < 0;
}

export function getRequiredUpdateMessage(currentVersion: string): string | undefined {
  const minimumVersion = getMinimumSupportedVersion();
  if (!minimumVersion || !isBelowMinimumSupportedVersion(currentVersion, minimumVersion)) return undefined;
  return `VEYRA ${currentVersion} is below the minimum supported version ${minimumVersion}. Open Settings > Updates to download and install the required update before starting another interview.`;
}
