/** One round of the interview plan, as the tracker displays it. */
export type RoundStep = {
  id: string;
  style: string;
  minutes: number;
  /** Cumulative minutes at which this round starts. */
  startMinute: number;
  state: "done" | "current" | "upcoming";
};

/**
 * Maps elapsed time onto the plan's rounds (§21.3, §25.3). The engine chooses
 * competencies rather than rounds, so the round is derived from the time budget
 * each round was given: a round is current once its window opens and until the
 * next one does. Rounds with no minutes defined are skipped rather than shown,
 * because a zero-length window has no meaning on screen.
 */
export function roundSteps(
  rounds: ReadonlyArray<{ id: string; minutes: number; style: string }>,
  elapsedMinutes: number,
): RoundStep[] {
  const steps: RoundStep[] = [];
  let cursor = 0;
  for (const round of rounds) {
    if (round.minutes <= 0) {
      continue;
    }
    const startMinute = cursor;
    cursor += round.minutes;
    steps.push({
      id: round.id,
      style: round.style,
      minutes: round.minutes,
      startMinute,
      state:
        elapsedMinutes < startMinute
          ? "upcoming"
          : elapsedMinutes < cursor
            ? "current"
            : "done",
    });
  }
  return steps;
}
