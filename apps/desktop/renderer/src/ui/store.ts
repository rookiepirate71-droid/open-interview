import type {
  ExtractionView,
  JobClassification,
  RubricSummary,
  StoredSession,
  WorkspaceSummary,
} from "../../../../../packages/shared/src/desktopApi";
import type {
  RubricVersionRecord,
} from "../../../../../packages/shared/src/persistence";
import type { SessionRouteAudit } from "../../../../../packages/shared/src/persistence";
import type { ClientSessionMetrics } from "../../../../../packages/shared/src/sessionMetrics";
import type { InterviewReport } from "../../../../../packages/shared/src/report";
import type { LocalStackReport } from "../../../../../packages/providers/src/detect";
import { beginSession, endSession, openStoredSession } from "./storeSession";
import { appendLine } from "./transcript";

export type Screen =
  | "home"
  | "intake"
  | "interview"
  | "report"
  | "settings"
  | "setup";

export type Phase =
  | "ready"
  | "starting"
  | "connecting"
  | "reconnecting"
  | "listening"
  | "muted"
  | "thinking"
  | "speaking"
  /** A text interview is waiting for the candidate to send a typed answer. */
  | "awaitingText"
  | "paused"
  | "ending"
  | "ended"
  | "error";

/**
 * How the candidate answers. A text interview never opens the microphone, so it
 * can run on a device where the OS blocks microphone access entirely.
 */
export type InterviewMode = "voice" | "text";

export type TranscriptLine = {
  id: string;
  role: "interviewer" | "candidate";
  text: string;
};

export type MotionTier = "auto" | "full" | "light" | "off";

export type TextSize = "default" | "large" | "xlarge";

export type Theme = "system" | "light" | "dark";

export type StoreState = {
  screen: Screen;
  phase: Phase;
  models: string[];
  selectedModel: string;
  /** A configured OpenAI-compatible provider used as the reasoning brain. */
  selectedBrainProviderId?: string;
  workspace?: WorkspaceSummary;
  /** The last local-stack detection: device, services, models, recommendation. */
  stack?: LocalStackReport;
  rubrics: RubricSummary[];
  approvedRubricId?: string;
  activeRubric?: RubricVersionRecord;
  classification?: JobClassification;
  draft?: ExtractionView;
  transcript: TranscriptLine[];
  caption?: string;
  report?: InterviewReport;
  /** Past completed interviews, most recent first. */
  sessions: StoredSession[];
  /** The stored session currently being viewed, when not a live one. */
  viewingSessionId?: string;
  /** Per-stage provider audit for the stored session being viewed. */
  routeAudit?: SessionRouteAudit[];
  /** Client-side audio/turn metrics for the stored session being viewed. */
  metrics?: ClientSessionMetrics;
  notice?: string;
  error?: string;
  degraded?: string;
  busy: boolean;
  consent: boolean;
  /** False when the OS reports no network. Local services still work. */
  online: boolean;
  muted: boolean;
  /** Selected audio input, or undefined for the system default. */
  audioDeviceId?: string;
  /** Selected audio output, or undefined for the system default. */
  outputDeviceId?: string;
  /** Whether the live caption region is shown during the interview. */
  captions: boolean;
  /** Whether the timer and round tracker are shown. */
  showTimer: boolean;
  /** Minutes of no activity before the interview asks if the candidate is there. */
  idleTimeoutMinutes: number;
  /** Strip the stored transcript and answers after the report is saved. */
  clearTranscriptOnComplete: boolean;
  silenceDurationMs: number;
  motion: MotionTier;
  textSize: TextSize;
  theme: Theme;
  startedAtMs?: number;
  finishedAtMs?: number;
  /** True when this is a practice run that is never saved. */
  practice: boolean;
  /** Chosen once and kept across interviews; voice is the default. */
  interviewMode: InterviewMode;
};

export const initialState: StoreState = {
  screen: "home",
  phase: "ready",
  models: [],
  selectedModel: "",
  rubrics: [],
  transcript: [],
  sessions: [],
  busy: false,
  consent: false,
  online: true,
  muted: false,
  captions: true,
  showTimer: true,
  idleTimeoutMinutes: 10,
  clearTranscriptOnComplete: false,
  silenceDurationMs: 1_000,
  motion: "auto",
  textSize: "default",
  theme: "light",
  practice: false,
  interviewMode: "voice",
};

export type StoreAction =
  | { type: "screen"; screen: Screen }
  | { type: "phase"; phase: Phase }
  | { type: "models"; models: string[] }
  | { type: "model"; model: string }
  | { type: "brain"; providerId?: string }
  | { type: "workspace"; workspace: WorkspaceSummary }
  | { type: "stack"; stack?: LocalStackReport }
  | { type: "rubrics"; rubrics: RubricSummary[] }
  | { type: "approved"; versionId?: string }
  | { type: "rubric"; rubric?: RubricVersionRecord }
  | { type: "classification"; classification?: JobClassification }
  | { type: "draft"; draft?: ExtractionView }
  | { type: "say"; line: Omit<TranscriptLine, "id"> }
  | { type: "caption"; text?: string }
  | { type: "transcript"; transcript: TranscriptLine[] }
  | { type: "report"; report?: InterviewReport }
  | { type: "sessions"; sessions: StoredSession[] }
  | { type: "viewSession"; session?: StoredSession }
  | { type: "notice"; notice?: string }
  | { type: "error"; error?: string }
  | { type: "clearError" }
  | { type: "degraded"; reason?: string }
  | { type: "busy"; busy: boolean }
  | { type: "consent"; consent: boolean }
  | { type: "online"; online: boolean }
  | { type: "muted"; muted: boolean }
  | { type: "audioDevice"; deviceId?: string }
  | { type: "outputDevice"; deviceId?: string }
  | { type: "captions"; captions: boolean }
  | { type: "showTimer"; showTimer: boolean }
  | { type: "idleTimeout"; minutes: number }
  | { type: "clearTranscriptOnComplete"; clear: boolean }
  | { type: "silence"; milliseconds: number }
  | { type: "motion"; motion: MotionTier }
  | { type: "textSize"; textSize: TextSize }
  | { type: "theme"; theme: Theme }
  | { type: "sessionStart"; startedAtMs: number; practice?: boolean }
  | { type: "sessionEnd"; finishedAtMs: number }
  | { type: "interviewMode"; mode: InterviewMode }
  | { type: "reset" };

export function reduce(state: StoreState, action: StoreAction): StoreState {
  switch (action.type) {
    case "screen":
      return { ...state, screen: action.screen };
    case "phase":
      return { ...state, phase: action.phase };
    case "models":
      return {
        ...state,
        models: action.models,
        selectedModel: state.selectedModel || action.models[0] || "",
      };
    case "model":
      return { ...state, selectedModel: action.model };
    case "brain":
      return {
        ...state,
        selectedBrainProviderId: action.providerId,
      };
    case "workspace":
      return { ...state, workspace: action.workspace };
    case "stack":
      return { ...state, stack: action.stack };
    case "rubrics":
      return { ...state, rubrics: action.rubrics };
    case "approved":
      return { ...state, approvedRubricId: action.versionId };
    case "rubric":
      return { ...state, activeRubric: action.rubric };
    case "classification":
      return { ...state, classification: action.classification };
    case "draft":
      return { ...state, draft: action.draft };
    case "say":
      return {
        ...state,
        transcript: appendLine(state.transcript, action.line),
      };
    case "caption":
      return { ...state, caption: action.text };
    case "transcript":
      return { ...state, transcript: action.transcript };
    case "report":
      return { ...state, report: action.report };
    case "sessions":
      return { ...state, sessions: action.sessions };
    case "viewSession":
      return openStoredSession(state, action.session);
    case "notice":
      return { ...state, notice: action.notice };
    case "error":
      return { ...state, error: action.error, phase: action.error ? "error" : state.phase };
    case "clearError":
      return {
        ...state,
        error: undefined,
        // An error sets the phase to "error"; dismissing it must return to a
        // usable phase instead of leaving the screen stuck.
        phase:
          state.phase === "error"
            ? state.startedAtMs !== undefined && state.finishedAtMs === undefined
              ? state.interviewMode === "text"
                ? "awaitingText"
                : "listening"
              : "ready"
            : state.phase,
      };
    case "degraded":
      return { ...state, degraded: action.reason };
    case "busy":
      return { ...state, busy: action.busy };
    case "consent":
      return { ...state, consent: action.consent };
    case "online":
      return { ...state, online: action.online };
    case "muted":
      if (action.muted) {
        // Only the idle/listening phases become "muted"; a turn that is being
        // thought about or spoken must keep its phase or the UI would look as
        // if the interview restarted when the button is pressed mid-turn.
        return {
          ...state,
          muted: true,
          phase:
            state.phase === "listening" || state.phase === "paused"
              ? "muted"
              : state.phase,
        };
      }
      return {
        ...state,
        muted: false,
        // Unmuting is not an interview lifecycle event. Restore the phase the
        // microphone was in instead of leaving it stuck on "muted" until the
        // next turn happens to overwrite it.
        phase:
          state.phase === "muted"
            ? state.startedAtMs !== undefined &&
              state.finishedAtMs === undefined
              ? "listening"
              : "ready"
            : state.phase,
      };
    case "audioDevice":
      return { ...state, audioDeviceId: action.deviceId };
    case "outputDevice":
      return { ...state, outputDeviceId: action.deviceId };
    case "captions":
      return { ...state, captions: action.captions };
    case "showTimer":
      return { ...state, showTimer: action.showTimer };
    case "idleTimeout":
      return { ...state, idleTimeoutMinutes: action.minutes };
    case "clearTranscriptOnComplete":
      return { ...state, clearTranscriptOnComplete: action.clear };
    case "silence":
      return { ...state, silenceDurationMs: action.milliseconds };
    case "motion":
      return { ...state, motion: action.motion };
    case "textSize":
      return { ...state, textSize: action.textSize };
    case "theme":
      return { ...state, theme: action.theme };
    case "sessionStart":
      return beginSession(state, action.startedAtMs, action.practice === true);
    case "sessionEnd":
      return endSession(state, action.finishedAtMs);
    case "interviewMode":
      return { ...state, interviewMode: action.mode };
    case "reset":
      return {
        ...initialState,
        models: state.models,
        selectedModel: state.selectedModel,
        selectedBrainProviderId: state.selectedBrainProviderId,
        captions: state.captions,
        showTimer: state.showTimer,
        idleTimeoutMinutes: state.idleTimeoutMinutes,
        clearTranscriptOnComplete: state.clearTranscriptOnComplete,
        outputDeviceId: state.outputDeviceId,
        theme: state.theme,
        // The answer mode is a preference, not part of the interview being
        // cleared: a candidate who cannot use a microphone must not be sent
        // back to the voice path by finishing an interview.
        interviewMode: state.interviewMode,
      };
  }
}

/**
 * Section 33.5: reduced motion wins over any tier the user picked, and Auto
 * stays static until the hardware meter can decide, because the CPU is busy
 * running models and presets never give up inference speed for animation.
 */
export function effectiveMotionTier(
  motion: MotionTier,
  prefersReducedMotion: boolean,
): "full" | "light" | "static" {
  if (prefersReducedMotion || motion === "off" || motion === "auto") {
    return "static";
  }
  return motion;
}

export { appendLine, fromStoredTranscript } from "./transcript";
export {
  beginSession,
  endSession,
  isSessionActive,
  openStoredSession,
  remainingMs,
} from "./storeSession";
export { roundSteps, type RoundStep } from "./roundPlan";
