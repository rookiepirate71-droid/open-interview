/**
 * A notification, an incoming call, or another window taking focus should not
 * leave the microphone open on an empty room. Capture pauses while the app is
 * in the background and resumes only when it is safe to listen again.
 */
export function shouldPauseForInterruption(state: {
  active: boolean;
  turnInProgress: boolean;
  muted: boolean;
}): boolean {
  return state.active && !state.turnInProgress && !state.muted;
}
