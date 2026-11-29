/* ============================================================================
   Feature flags with a per-platform kill switch.
   ----------------------------------------------------------------------------
   A flag is off unless the workspace says otherwise, except for the local
   features that already shipped. A rule can be a boolean or an object with
   `enabled` and an optional platform list, so a company can turn a feature on
   for Windows only without changing code.
   ========================================================================== */

export type FeatureFlag = "practiceMode" | "cloudProviders" | "micTest" | "bargeIn";

export type FeatureFlagRule = {
  enabled: boolean;
  /** If present, the flag is false on every platform not listed. */
  platforms?: string[];
};

export type FeatureFlagConfig = Partial<
  Record<FeatureFlag, boolean | FeatureFlagRule>
>;

export const defaultFeatureFlags: Record<FeatureFlag, boolean> = {
  practiceMode: true,
  cloudProviders: false,
  micTest: true,
  bargeIn: true,
};

export function resolveFeatureFlags(
  config: FeatureFlagConfig | undefined,
  platform: string,
): Record<FeatureFlag, boolean> {
  const resolved = { ...defaultFeatureFlags };
  for (const [key, rule] of Object.entries(config ?? {})) {
    const flag = key as FeatureFlag;
    if (!(flag in resolved)) continue;
    if (typeof rule === "boolean") {
      resolved[flag] = rule;
      continue;
    }
    if (typeof rule !== "object" || rule === null) continue;
    if (typeof rule.enabled !== "boolean") continue;
    if (Array.isArray(rule.platforms) && !rule.platforms.includes(platform)) {
      resolved[flag] = false;
      continue;
    }
    resolved[flag] = rule.enabled;
  }
  return resolved;
}
