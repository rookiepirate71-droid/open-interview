import type { Competency } from "../../shared/src/rubric";

const rawWeight = { required: 3, preferred: 1 } as const;
const minutesPerTurn = 1.5;

/**
 * Largest-remainder rounding shared by both weight paths. Floors are never
 * raised, so the total can never exceed 100; the leftover points go to the
 * largest fractional parts, with insertion order breaking ties.
 */
function largestRemainder(
  entries: ReadonlyArray<{ id: string; raw: number }>,
): Map<string, number> {
  if (entries.length === 0) {
    return new Map();
  }
  const total = entries.reduce((sum, entry) => sum + entry.raw, 0);
  if (total === 0) {
    return new Map(entries.map((entry) => [entry.id, 0]));
  }

  const exact = entries.map((entry) => (entry.raw / total) * 100);
  const floors = exact.map((value) => Math.floor(value));
  let leftover = 100 - floors.reduce((sum, value) => sum + value, 0);

  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((left, right) => right.fraction - left.fraction);
  const bonusOrder = new Set<number>();
  for (const entry of order) {
    if (leftover <= 0) {
      break;
    }
    bonusOrder.add(entry.index);
    leftover -= 1;
  }

  return new Map(
    entries.map((entry, index) => [
      entry.id,
      floors[index] + (bonusOrder.has(index) ? 1 : 0),
    ]),
  );
}

export function distributeWeights(
  entries: ReadonlyArray<{ id: string; required?: boolean }>,
): Map<string, number> {
  return largestRemainder(
    entries.map((entry) => ({
      id: entry.id,
      raw: entry.required ? rawWeight.required : rawWeight.preferred,
    })),
  );
}

/**
 * A blank competency for the review screen's "add by hand" path. It has no
 * source span, so it is marked inferred and keeps its provenance honest rather
 * than pretending the model wrote it. The id is the first free one in the
 * sequence, so the validator's uniqueness rule always holds.
 */
export function emptyCompetency(existingIds: readonly string[]): Competency {
  const taken = new Set(existingIds);
  let index = 1;
  while (taken.has(`competency-${index}`)) {
    index += 1;
  }
  return {
    id: `competency-${index}`,
    name: "",
    weight: 0,
    required: false,
    signals: ["", "", ""],
    questions: [{ text: "" }, { text: "" }],
    anchors: { "1": "", "2": "", "3": "", "4": "", "5": "" },
    inferred: true,
  };
}

/**
 * Reallocates weights proportionally so they still total exactly 100, which is
 * what the review screen needs after someone drops or adds a competency.
 */
export function redistributeWeights(
  entries: ReadonlyArray<{ id: string; weight: number }>,
): Map<string, number> {
  return largestRemainder(
    entries.map((entry) => ({
      id: entry.id,
      raw: Math.max(0, entry.weight),
    })),
  );
}

export function estimateDurationMinutes(
  competencies: number,
  maxFollowupsPerCompetency: number,
): number {
  return (
    Math.round(
      competencies * (1 + maxFollowupsPerCompetency) * minutesPerTurn * 10,
    ) / 10
  );
}
