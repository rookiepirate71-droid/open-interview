/**
 * The version contract between the desktop client and anything it talks to.
 *
 * There is no server today, so the contract is small and explicit: the app
 * version follows semver, the IPC protocol has an integer version, and the
 * stored data has a schema version. A future server or sidecar can compare
 * these three numbers instead of guessing from a build string.
 */
export type VersionContract = {
  appVersion: string;
  protocolVersion: number;
  dataSchemaVersion: number;
};

export const protocolVersion = 1;
export const dataSchemaVersion = 1;

export const currentVersionContract: VersionContract = {
  appVersion: "0.1.7",
  protocolVersion,
  dataSchemaVersion,
};

const semverPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;

export function parseSemver(
  value: string,
): { major: number; minor: number; patch: number } | undefined {
  const match = semverPattern.exec(value.trim());
  if (!match) return undefined;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

/** Negative when left is older, positive when newer, zero when equal. */
export function compareSemver(left: string, right: string): number | undefined {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (!a || !b) return undefined;
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

export type CompatibilityResult =
  | { compatible: true }
  | { compatible: false; reasons: string[] };

/**
 * A peer is compatible when its protocol and schema versions match exactly and
 * its app version is at least the minimum this build supports. Protocol and
 * schema changes are breaking by definition; a new patch or minor app version
 * is not.
 */
export function checkCompatibility(
  peer: Partial<VersionContract>,
  minimumAppVersion = currentVersionContract.appVersion,
): CompatibilityResult {
  const reasons: string[] = [];
  if (peer.protocolVersion !== currentVersionContract.protocolVersion) {
    reasons.push(
      `protocol ${peer.protocolVersion ?? "missing"} does not match ${currentVersionContract.protocolVersion}`,
    );
  }
  if (peer.dataSchemaVersion !== currentVersionContract.dataSchemaVersion) {
    reasons.push(
      `data schema ${peer.dataSchemaVersion ?? "missing"} does not match ${currentVersionContract.dataSchemaVersion}`,
    );
  }
  if (typeof peer.appVersion !== "string") {
    reasons.push("app version is missing");
  } else {
    const order = compareSemver(peer.appVersion, minimumAppVersion);
    if (order === undefined) {
      reasons.push(`app version "${peer.appVersion}" is not semver`);
    } else if (order < 0) {
      reasons.push(
        `app version ${peer.appVersion} is older than ${minimumAppVersion}`,
      );
    }
  }
  return reasons.length === 0 ? { compatible: true } : { compatible: false, reasons };
}
