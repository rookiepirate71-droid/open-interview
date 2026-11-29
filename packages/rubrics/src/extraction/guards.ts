import type { ScoreLevel } from "../../../shared/src/rubric";

export const scoreLevels: ScoreLevel[] = ["1", "2", "3", "4", "5"];

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function stringList(
  value: unknown,
  { min, max }: { min: number; max?: number },
): string[] | undefined {
  if (
    !Array.isArray(value) ||
    value.length < min ||
    (max !== undefined && value.length > max)
  ) {
    return undefined;
  }
  const trimmed = value.filter(nonEmptyString).map((entry) => entry.trim());
  return trimmed.length === value.length ? trimmed : undefined;
}
