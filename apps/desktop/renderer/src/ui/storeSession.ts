import type { StoredSession } from "../../../../../packages/shared/src/desktopApi";
import type { StoreState } from "./store";
import { fromStoredTranscript } from "./transcript";

/**
 * Clears everything that belongs to one interview while leaving navigation,
 * the loaded rubric, and user settings alone. Keeping the field list here makes
 * "what survives a new session" a single reviewable place.
 */
export function beginSession(
  state: StoreState,
  startedAtMs: number,
  practice = false,
): StoreState {
  return {
    ...state,
    transcript: [],
    caption: undefined,
    report: undefined,
    notice: undefined,
    error: undefined,
    degraded: undefined,
    // A new interview is not the stored one the report screen may have been
    // showing; keeping this would point Rescore and support at the old session.
    viewingSessionId: undefined,
    startedAtMs,
    finishedAtMs: undefined,
    practice,
    routeAudit: undefined,
    metrics: undefined,
  };
}

export function endSession(
  state: StoreState,
  finishedAtMs: number,
): StoreState {
  return { ...state, finishedAtMs };
}

/**
 * Opens a stored interview in the report view. A failed open (the session was
 * deleted, or a delete raced the read) must not leave the previous interview's
 * report on screen.
 */
export function openStoredSession(
  state: StoreState,
  session: StoredSession | undefined,
): StoreState {
  if (!session) {
    return {
      ...state,
      viewingSessionId: undefined,
      report: undefined,
      routeAudit: undefined,
      metrics: undefined,
      transcript: [],
      caption: undefined,
    };
  }
  return {
    ...state,
    viewingSessionId: session.id,
    report: session.report,
    routeAudit: session.routeAudit,
    metrics: session.metrics,
    practice: session.practice === true,
    transcript: fromStoredTranscript(session),
    screen: "report",
  };
}

export function remainingMs(
  state: Pick<StoreState, "startedAtMs" | "activeRubric">,
  nowMs: number,
): number | undefined {
  if (state.startedAtMs === undefined) {
    return undefined;
  }
  const duration = (state.activeRubric?.rubric.duration_minutes ?? 0) * 60_000;
  const elapsed = nowMs - state.startedAtMs;
  return Math.max(0, duration - elapsed);
}

export function isSessionActive(
  state: Pick<StoreState, "startedAtMs" | "finishedAtMs">,
): boolean {
  return state.startedAtMs !== undefined && state.finishedAtMs === undefined;
}
