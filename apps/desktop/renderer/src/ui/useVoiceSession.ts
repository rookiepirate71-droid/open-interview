import { useCallback, useEffect, useRef } from "react";
import type { DesktopApi, LiveSessionSnapshot, SpokenReply } from "../../../../../packages/shared/src/desktopApi";
import {
  startContinuousVoiceCapture,
  streamStallMs,
  type ContinuousVoiceCapture,
} from "../../continuousVoiceCapture";
import { CaptureFailure } from "../../audio";
import { microphoneAccessGuidance } from "../../microphoneAccess";
import { shouldPauseForInterruption } from "./interruption";
import { sessionModeAfter } from "./interviewMode";
import { planSessionStart } from "./sessionStartGate";
import type { InterviewMode } from "./store";
import { createSessionMetricsCollector, meterTurn } from "./sessionMetrics";
import { useStore } from "./storeContext";

/** Restarts attempted after the microphone drops before giving up on it. */
const maxRecoveryAttempts = 3;

/**
 * Owns the microphone, the audio element and the turn loop. This is device
 * plumbing rather than business logic: every decision about what to ask, when
 * to wrap up and how to score comes from the main process over IPC.
 */
export function useVoiceSession(api: DesktopApi) {
  const { state, dispatch } = useStore();
  const captureRef = useRef<ContinuousVoiceCapture | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const bargeInRef = useRef<() => void>(() => {});
  const bargeInEnabledRef = useRef(true);
  bargeInEnabledRef.current = state.workspace?.features.bargeIn !== false;
  const activeRef = useRef(false);
  const mutedRef = useRef(false);
  const turnRef = useRef(false);
  // Tracked in a ref rather than read from state, so the audio "finished"
  // callback and endSession always see the report as it is now instead of the
  // value captured when those callbacks were created.
  const hasReportRef = useRef(false);
  // The hook is mounted for the whole app, so starting has to be guarded here as
  // well as in the main process: a double click would otherwise open a second
  // microphone stream and lose the first.
  const startingRef = useRef(false);
  /**
   * Bumped whenever work is superseded. Every asynchronous continuation carries
   * the generation it started in and does nothing if it no longer matches,
   * which is what stops a reply arriving after the interview was ended from
   * writing into a torn-down session.
   */
  const generationRef = useRef(0);
  const silenceDurationRef = useRef(state.silenceDurationMs);
  silenceDurationRef.current = state.silenceDurationMs;
  const outputDeviceRef = useRef(state.outputDeviceId);
  outputDeviceRef.current = state.outputDeviceId;
  const clearTranscriptRef = useRef(state.clearTranscriptOnComplete);
  clearTranscriptRef.current = state.clearTranscriptOnComplete;
  // The candidate's preference, as chosen on Home. Read when a session starts
  // and by the preference-change effect below, never by a handler that can
  // outlive a render: those read the session snapshot instead.
  const modeRef = useRef(state.interviewMode);
  modeRef.current = state.interviewMode;
  /**
   * The answer mode in force for the live session, snapshotted when it starts.
   *
   * It only ever moves towards "text" (see `sessionModeAfter`), so a handler
   * that runs after a preference change cannot make the microphone and the UI
   * disagree: a voice interview switched to text closes its capture, and a text
   * interview never acquires one.
   */
  const sessionModeRef = useRef<InterviewMode>("voice");
  const metricsRef = useRef(createSessionMetricsCollector());
  const turnAbortRef = useRef<AbortController | null>(null);
  const segmentStartedAtRef = useRef(0);
  const recoveryRef = useRef(false);
  const recoveryAttemptsRef = useRef(0);

  function nextGeneration(): number {
    generationRef.current += 1;
    return generationRef.current;
  }

  function cancelPendingWork(): void {
    nextGeneration();
    turnAbortRef.current?.abort();
    turnAbortRef.current = null;
    bargeInRef.current = () => {};
    captureRef.current?.setPlaybackActive(false);
    const player = audioRef.current;
    audioRef.current = null;
    if (player) {
      player.pause();
      URL.revokeObjectURL(player.src);
    }
  }

  useEffect(() => {
    return () => {
      activeRef.current = false;
      void captureRef.current?.stop();
      const player = audioRef.current;
      if (player) {
        player.pause();
        URL.revokeObjectURL(player.src);
      }
    };
  }, []);

  /**
   * Chromium does not reliably announce a route change on every platform, so
   * the load-bearing check is simply "no audio arrived": the segment never
   * starts, the phase stays "listening", and without this the candidate would
   * wait forever on a dead microphone.
   */
  useEffect(() => {
    const watchdog = window.setInterval(() => {
      const capture = captureRef.current;
      if (!activeRef.current || !capture || mutedRef.current || turnRef.current) {
        return;
      }
      if (recoveryRef.current) {
        return;
      }
      const silentMs = performance.now() - capture.lastAudioAtMs();
      if (silentMs > streamStallMs) {
        void recoverCapture?.(`no audio for ${Math.round(silentMs)}ms`);
      }
    }, Math.max(250, Math.floor(streamStallMs / 6)));

    return () => window.clearInterval(watchdog);
  }, []);

  const resumeListening = useCallback(() => {
    turnRef.current = false;
    bargeInRef.current = () => {};
    if (!activeRef.current) {
      return;
    }
    // A text interview has no capture to reopen; the next turn starts when the
    // candidate sends a typed answer, so the prompt is the phase.
    if (sessionModeRef.current === "text") {
      dispatch({ type: "phase", phase: "awaitingText" });
      return;
    }
    captureRef.current?.setPlaybackActive(false);
    captureRef.current?.setListening(!mutedRef.current);
    dispatch({ type: "phase", phase: mutedRef.current ? "muted" : "listening" });
  }, [dispatch]);

  /**
   * The one place a live session reconciles its answer mode with the devices it
   * holds. It runs on a screen change and on a preference change, because those
   * are the two ways a session can find itself in text mode: the candidate
   * leaves the interview, changes the mode, and comes back; or the mode moved
   * while a capture was being opened.
   *
   * A text session never keeps a capture — that is the promise the mode exists
   * to make — and the session only ever narrows towards text
   * (`sessionModeAfter`), so a text interview can never acquire a microphone it
   * did not open.
   */
  useEffect(() => {
    if (!activeRef.current) {
      return;
    }
    sessionModeRef.current = sessionModeAfter(
      sessionModeRef.current,
      state.interviewMode,
    );
    if (sessionModeRef.current === "text") {
      // Whatever produced it, a capture must not survive in a text interview.
      const stale = captureRef.current;
      captureRef.current = null;
      void stale?.stop();
      dispatch({ type: "notice", notice: undefined });
      // Leave "thinking" alone: the reply for the abandoned voice turn is still
      // coming, and its text branch settles the phase when it lands.
      if (!turnRef.current) {
        dispatch({ type: "phase", phase: "awaitingText" });
      }
      return;
    }
    const capture = captureRef.current;
    if (!capture) {
      return;
    }
    if (state.screen === "interview" && !mutedRef.current && !turnRef.current) {
      capture.setPlaybackActive(false);
      capture.setListening(true);
      dispatch({ type: "phase", phase: "listening" });
    } else {
      capture.setPlaybackActive(false);
      capture.setListening(false);
    }
  }, [dispatch, state.interviewMode, state.screen]);

  // A notification, an incoming call, or another app taking focus pauses the
  // microphone; returning resumes only when no turn is in flight.
  useEffect(() => {
    const pause = () => {
      // A text interview has no capture to pause and no audio to silence, so
      // "Paused" and the "Audio paused" notice would both be false. Leaving the
      // phase alone keeps "Waiting for your answer" accurate.
      if (sessionModeRef.current === "text") {
        return;
      }
      if (
        !shouldPauseForInterruption({
          active: activeRef.current,
          turnInProgress: turnRef.current,
          muted: mutedRef.current,
        })
      ) {
        return;
      }
      captureRef.current?.setListening(false);
      dispatch({ type: "phase", phase: "paused" });
      dispatch({
        type: "notice",
        notice:
          "Audio paused while the window is in the background. Return to the interview to resume.",
      });
    };
    const resume = () => {
      if (!activeRef.current || mutedRef.current || turnRef.current) {
        return;
      }
      // Same rule as `resumeListening`: a text interview goes back to waiting
      // for a typed answer instead of claiming the microphone is listening.
      if (sessionModeRef.current === "text") {
        dispatch({ type: "phase", phase: "awaitingText" });
        dispatch({ type: "notice", notice: undefined });
        return;
      }
      captureRef.current?.setListening(true);
      dispatch({ type: "phase", phase: "listening" });
      dispatch({ type: "notice", notice: undefined });
    };
    const onVisibility = () => {
      if (document.hidden) pause();
      else resume();
    };
    window.addEventListener("blur", pause);
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", pause);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [dispatch]);

  const playReply = useCallback(
    (reply: SpokenReply, generation: number) => {
      // Superseded or already closed: a reply from a cancelled turn must not
      // touch the transcript, the audio element or the phase.
      if (generation !== generationRef.current || !activeRef.current) {
        return;
      }
      if (reply.transcript) {
        dispatch({ type: "say", line: { role: "candidate", text: reply.transcript } });
      }
      dispatch({ type: "say", line: { role: "interviewer", text: reply.reply } });
      dispatch({ type: "caption", text: reply.reply });
      if (reply.report) {
        hasReportRef.current = true;
        dispatch({ type: "report", report: reply.report });
      }

      // A text interview never speaks and never touches the audio element. The
      // reply is already on screen as a transcript line and a caption, so the
      // turn ends here instead of waiting for a playback that will not happen.
      if (sessionModeRef.current === "text") {
        turnRef.current = false;
        bargeInRef.current = () => {};
        if (reply.endAfterPlayback) {
          void endSession();
          return;
        }
        dispatch({ type: "phase", phase: "awaitingText" });
        return;
      }

      // An ending turn may carry no audio at all (docs/company/IPC_CONTRACT.md):
      // the text and any report are complete, so there is nothing to play. That
      // is not a playback failure. Building an `Audio` for a zero-byte buffer
      // fires `error`, and `finish(true)` would then skip `endSession` — which
      // strands a finished interview on a live microphone after its closing
      // line, with a report that is never saved.
      if (reply.audio.length === 0) {
        turnRef.current = false;
        bargeInRef.current = () => {};
        if (reply.endAfterPlayback) {
          void endSession();
          return;
        }
        // Mid-interview turns are contracted to arrive as errors rather than
        // silence, so this is only a safety net: keep the session usable.
        resumeListening();
        return;
      }

      const previous = audioRef.current;
      if (previous) {
        audioRef.current = null;
        previous.pause();
        URL.revokeObjectURL(previous.src);
      }

      const capture = captureRef.current;
      const bargeIn = bargeInEnabledRef.current && !reply.endAfterPlayback;
      // Keep the microphone open while the interviewer speaks so the candidate
      // can interrupt. The barge-in gate is higher and uses Chromium's AEC to
      // reject the interviewer's own voice from the speakers.
      if (bargeIn) {
        capture?.setListening(!mutedRef.current);
        capture?.setPlaybackActive(true);
      } else {
        capture?.setPlaybackActive(false);
        capture?.setListening(false);
      }
      const blob = new Blob([new Uint8Array(reply.audio).buffer], {
        type: "audio/wav",
      });
      const url = URL.createObjectURL(blob);
      const player = new Audio(url);
      audioRef.current = player;
      const sinkId = outputDeviceRef.current;
      if (sinkId && "setSinkId" in player) {
        void (
          player as HTMLAudioElement & {
            setSinkId(id: string): Promise<void>;
          }
        )
          .setSinkId(sinkId)
          .catch(() => {
            // The system default still plays; the preference is not fatal.
          });
      }

      let finished = false;
      const finish = (failed = false, barged = false) => {
        if (finished) {
          return;
        }
        finished = true;
        bargeInRef.current = () => {};
        URL.revokeObjectURL(url);
        if (audioRef.current === player) {
          audioRef.current = null;
        }
        if (generation !== generationRef.current || !activeRef.current) {
          return;
        }
        if (barged) {
          // Stop the voice, keep the microphone open, and let the detector
          // finish the candidate's segment. Do not call resumeListening: it
          // resets the detector and would drop the start of the interruption.
          captureRef.current?.setPlaybackActive(false);
          turnRef.current = false;
          dispatch({
            type: "phase",
            phase: mutedRef.current ? "muted" : "listening",
          });
          return;
        }
        if (!failed && reply.endAfterPlayback) {
          void endSession();
          return;
        }
        resumeListening();
        if (failed) {
          dispatch({
            type: "degraded",
            reason: "Audio output is unavailable. Captions are still on.",
          });
        }
      };

      bargeInRef.current = () => {
        player.pause();
        finish(false, true);
      };
      player.addEventListener("ended", () => finish(), { once: true });
      player.addEventListener("error", () => finish(true), { once: true });
      dispatch({ type: "phase", phase: "speaking" });
      void player.play().catch(() => finish(true));
    },
    // endSession is declared below and stable for the life of the session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dispatch, resumeListening],
  );

  const endSession = useCallback(async () => {
    dispatch({ type: "phase", phase: "ending" });
    cancelPendingWork();
    activeRef.current = false;
    turnRef.current = false;
    const hadReport = hasReportRef.current;
    const player = audioRef.current;
    audioRef.current = null;
    if (player) {
      player.pause();
      URL.revokeObjectURL(player.src);
    }
    try {
      await captureRef.current?.stop();
      captureRef.current = null;
      await api.endSession({
        clearTranscript: clearTranscriptRef.current,
        metrics: metricsRef.current.snapshot(),
      });
      mutedRef.current = false;
      dispatch({ type: "muted", muted: false });
      dispatch({ type: "sessionEnd", finishedAtMs: Date.now() });
      dispatch({ type: "phase", phase: "ended" });
      dispatch({
        type: "notice",
        notice: hadReport
          ? "Interview ended. The report is ready."
          : "Interview ended.",
      });
      dispatch({ type: "screen", screen: hadReport ? "report" : "home" });
    } catch (error) {
      dispatch({
        type: "error",
        error: error instanceof Error ? error.message : "Could not end the session.",
      });
    }
  }, [api, dispatch]);

  async function submitTurn(audio: Uint8Array): Promise<void> {
    if (!activeRef.current || mutedRef.current || turnRef.current) {
      return;
    }
    const generation = nextGeneration();
    turnRef.current = true;
    segmentStartedAtRef.current = performance.now();
    captureRef.current?.setListening(false);
    dispatch({ type: "phase", phase: "thinking" });
    dispatch({ type: "notice", notice: undefined });
    // A previous failure must not linger over the new attempt.
    dispatch({ type: "clearError" });

    const controller = new AbortController();
    turnAbortRef.current = controller;
    try {
      const reply = await meterTurn(metricsRef.current, () =>
        api.submitAudio(audio),
      );
      playReply(reply, generation);
    } catch (error) {
      if (generation !== generationRef.current) {
        return;
      }
      // The error is raised first and listening resumes after, so the phase
      // ends on the truth: the microphone is open again.
      dispatch({
        type: "error",
        error:
          error instanceof Error
            ? error.message
            : "The speech service did not answer.",
      });
      resumeListening();
    } finally {
      if (turnAbortRef.current === controller) {
        turnAbortRef.current = null;
      }
    }
  }

  /**
   * Open the chosen input, falling back to the system default when the chosen
   * device disappeared. The fallback is announced and the stale choice is
   * cleared so the next interview does not retry a missing device.
   */
  async function openCapture(
    deviceId: string | undefined,
  ): Promise<ContinuousVoiceCapture> {
    const open = (id: string | undefined) =>
      startContinuousVoiceCapture({
        deviceId: id,
        onVoiceSegment: (audio) => void submitTurn(audio),
        onBargeIn: () => bargeInRef.current(),
        silenceDurationMs: silenceDurationRef.current,
        onError: (failure) => void recoverCapture(failure.message),
        onAudioLevel: (level) => metricsRef.current.recordAudioLevel(level),
      });

    try {
      return await open(deviceId);
    } catch (error) {
      if (
        !deviceId ||
        !(error instanceof CaptureFailure) ||
        error.kind !== "no-input-device"
      ) {
        throw error;
      }
      const capture = await open(undefined);
      dispatch({ type: "audioDevice", deviceId: undefined });
      dispatch({
        type: "notice",
        notice:
          "The selected microphone is unavailable. Using the system default.",
      });
      return capture;
    }
  }

  /**
   * An unplugged headset or a revoked permission leaves the track ended and the
   * context open, so capture would sit in "listening" recording nothing. The
   * restart is debounced and bounded, then gives up and says so.
   */
  const recoverCapture = useCallback(
    async (reason: string) => {
      if (!activeRef.current || recoveryRef.current) {
        return;
      }
      // There is no capture to recover in a text interview, and reopening one
      // would break the promise the mode exists to make.
      if (sessionModeRef.current === "text") {
        return;
      }
      if (recoveryAttemptsRef.current >= maxRecoveryAttempts) {
        recoveryAttemptsRef.current = 0;
        dispatch({
          type: "error",
          error: `The microphone stopped working (${reason}). Reconnect it and start a new interview.`,
        });
        return;
      }
      recoveryAttemptsRef.current += 1;
      recoveryRef.current = true;
      metricsRef.current.recordDeviceChange();
      try {
        dispatch({ type: "phase", phase: "reconnecting" });
        await captureRef.current?.stop();
        captureRef.current = await openCapture(state.audioDeviceId);
        // The preference can move to text while the device is opening. A text
        // interview must not adopt the capture that resolves after it, so
        // re-read the mode; the guard at the top of this callback narrowed the
        // ref to "voice" for TypeScript, hence the assertion.
        const modeAfterReopen = sessionModeRef.current as InterviewMode;
        if (modeAfterReopen === "text") {
          await captureRef.current.stop();
          captureRef.current = null;
          dispatch({ type: "phase", phase: "awaitingText" });
          return;
        }
        metricsRef.current.recordReconnect();
        captureRef.current.setPlaybackActive(false);
        captureRef.current.setListening(!mutedRef.current && !turnRef.current);
        dispatch({
          type: "phase",
          phase: mutedRef.current ? "muted" : "listening",
        });
      } catch (error) {
        dispatch({
          type: "error",
          error:
            error instanceof Error
              ? error.message
              : "The microphone could not be reopened.",
        });
        resumeListening();
      } finally {
        recoveryRef.current = false;
      }
    },
    [dispatch, resumeListening, state.audioDeviceId],
  );

  const startSession = useCallback(
    async (
      rubricVersionId?: string,
      practice = false,
      candidateBrief?: string,
    ) => {
      if (startingRef.current) {
        return;
      }
      if (!state.selectedModel && !state.selectedBrainProviderId) {
        dispatch({
          type: "error",
          error: "Choose a local model or a cloud brain first.",
        });
        return;
      }
      if (!state.consent) {
        dispatch({
          type: "error",
          error: "Confirm the notice about this being an AI interview to begin.",
        });
        return;
      }
      metricsRef.current.reset();
      const mode = modeRef.current;
      // Windows can block desktop apps at the OS level before getUserMedia is
      // ever called. Say exactly where to fix it instead of showing a generic
      // permission error after the interview screen opens. A text interview
      // never asks the OS at all: that is what makes it usable when the answer
      // would be "blocked".
      const access =
        mode === "text"
          ? undefined
          : await api.getMicrophoneAccess().catch(() => "unknown" as const);
      const decision = planSessionStart(mode, access);
      if (decision.kind === "refuse") {
        dispatch({
          type: "error",
          error: microphoneAccessGuidance(decision.access),
        });
        return;
      }
      startingRef.current = true;
      dispatch({ type: "busy", busy: true });
      dispatch({ type: "screen", screen: "interview" });
      dispatch({ type: "phase", phase: "connecting" });
      try {
        // The rubric and model are resolved before the microphone opens, so a
        // candidate is never prompted for mic access by a session that was
        // never going to start.
        const opening = await api.startSession(
          state.selectedModel,
          rubricVersionId,
          practice,
          state.selectedBrainProviderId,
          candidateBrief,
          // The session's mode is fixed here. Text never synthesizes, so a
          // machine with no speech engine can hold an interview at all.
          mode,
        );
        activeRef.current = true;
        turnRef.current = false;
        mutedRef.current = false;
        dispatch({ type: "muted", muted: false });
        hasReportRef.current = false;
        recoveryAttemptsRef.current = 0;
        const generation = nextGeneration();
        // The preference can change while the rubric and the opening question are
        // resolving. Take the session snapshot here, and never open a microphone
        // for a session that has become a text one.
        sessionModeRef.current = sessionModeAfter(mode, modeRef.current);

        let capture: ContinuousVoiceCapture | null = null;
        if (decision.needsMicrophone && sessionModeRef.current !== "text") {
          capture = await openCapture(state.audioDeviceId);
        }
        // The preference can change while the device is opening. This is the one
        // window where a text session could otherwise end up holding a capture,
        // so re-read the snapshot through an explicitly typed local: TypeScript
        // still believes the ref holds `voice` from the guard above.
        const modeAfterOpening: InterviewMode = sessionModeRef.current;
        if (capture && modeAfterOpening === "text") {
          await capture.stop();
          capture = null;
        }
        // Only adopted once it exists: an earlier capture must never be left
        // running by being overwritten here.
        if (capture) {
          captureRef.current = capture;
          capture.setPlaybackActive(false);
          capture.setListening(!mutedRef.current);
        } else {
          // A capture left over from an earlier voice interview would otherwise
          // keep recording straight through a text interview.
          await captureRef.current?.stop();
          captureRef.current = null;
        }
        dispatch({ type: "sessionStart", startedAtMs: Date.now(), practice });
        playReply(opening, generation);
      } catch (error) {
        activeRef.current = false;
        turnRef.current = false;
        await captureRef.current?.stop();
        captureRef.current = null;
        dispatch({
          type: "error",
          error:
            error instanceof CaptureFailure
              ? error.message
              : error instanceof Error
                ? error.message
                : "Could not start the interview.",
        });
        dispatch({ type: "screen", screen: "home" });
      } finally {
        startingRef.current = false;
        dispatch({ type: "busy", busy: false });
      }
    },
    [
      api,
      dispatch,
      playReply,
      recoverCapture,
      resumeListening,
      state.consent,
      state.selectedModel,
      state.selectedBrainProviderId,
      state.audioDeviceId,
    ],
  );

  /**
   * Reopen the microphone for a session that is still live in the main
   * process. Used after a renderer crash or reload; it never starts a new
   * interview or calls `startSession` again.
   */
  const resumeLiveSession = useCallback(
    async (snapshot: LiveSessionSnapshot): Promise<boolean> => {
      if (!snapshot.active || activeRef.current) {
        return false;
      }
      activeRef.current = true;
      turnRef.current = false;
      mutedRef.current = false;
      dispatch({ type: "muted", muted: false });
      hasReportRef.current = false;
      recoveryAttemptsRef.current = 0;
      nextGeneration();
      try {
        // Snapshot the mode restored at startup. The store reads it during the
        // first render, before this resumes, so a text interview that was
        // reloaded never reopens the microphone. The stored preference is
        // authoritative here because the mode cannot change while a session is
        // live (Home fixes the control, and the hook closes a capture if it
        // moves to text anyway).
        sessionModeRef.current = modeRef.current;
        const textMode = sessionModeRef.current === "text";
        if (!textMode) {
          const capture = await openCapture(state.audioDeviceId);
          captureRef.current = capture;
          capture.setPlaybackActive(false);
          capture.setListening(true);
        } else {
          await captureRef.current?.stop();
          captureRef.current = null;
        }
        dispatch({
          type: "sessionStart",
          startedAtMs: snapshot.startedAtMs ?? Date.now(),
          practice: snapshot.practice === true,
        });
        dispatch({ type: "phase", phase: textMode ? "awaitingText" : "listening" });
        dispatch({
          type: "notice",
          notice: "Recovered the live interview after the window restarted.",
        });
        return true;
      } catch (error) {
        activeRef.current = false;
        dispatch({
          type: "error",
          error:
            error instanceof CaptureFailure
              ? error.message
              : error instanceof Error
                ? error.message
                : "The microphone could not be reopened after the restart.",
        });
        return false;
      }
    },
    [dispatch, state.audioDeviceId],
  );

  const submitText = useCallback(
    async (text: string): Promise<boolean> => {
      if (!activeRef.current || turnRef.current) {
        return false;
      }
      turnRef.current = true;
      captureRef.current?.setListening(false);
      dispatch({ type: "phase", phase: "thinking" });
      dispatch({ type: "clearError" });
      try {
        const reply = await meterTurn(metricsRef.current, () =>
          api.submitText(text),
        );
        playReply(reply, generationRef.current);
        return true;
      } catch (error) {
        dispatch({
          type: "error",
          error: error instanceof Error ? error.message : "Could not send that answer.",
        });
        resumeListening();
        return false;
      }
    },
    [api, dispatch, playReply, resumeListening],
  );

  const requestEnd = useCallback(() => {
    if (!activeRef.current || turnRef.current) {
      return;
    }
    turnRef.current = true;
    captureRef.current?.setListening(false);
    dispatch({ type: "phase", phase: "thinking" });
    dispatch({ type: "clearError" });
    void api
      .requestEndConfirmation()
      .then((reply) => playReply(reply, generationRef.current))
      .catch((error: unknown) => {
        dispatch({
          type: "error",
          error: error instanceof Error ? error.message : "Could not ask that.",
        });
        resumeListening();
      });
  }, [api, dispatch, playReply, resumeListening]);

  const repeatQuestion = useCallback(() => {
    if (!activeRef.current || turnRef.current) {
      return;
    }
    turnRef.current = true;
    captureRef.current?.setListening(false);
    dispatch({ type: "phase", phase: "thinking" });
    dispatch({ type: "clearError" });
    void api
      .repeatQuestion()
      .then((reply) => playReply(reply, generationRef.current))
      .catch((error: unknown) => {
        dispatch({
          type: "error",
          error:
            error instanceof Error ? error.message : "Could not repeat that.",
        });
        resumeListening();
      });
  }, [api, dispatch, playReply, resumeListening]);

  const toggleMute = useCallback(() => {
    // A keyboard shortcut can reach this during a text interview, where there
    // is no microphone to mute and the chip would otherwise claim one exists.
    if (sessionModeRef.current === "text") {
      return;
    }
    const nextMuted = !mutedRef.current;
    mutedRef.current = nextMuted;
    const capture = captureRef.current;
    capture?.setMuted(nextMuted);
    dispatch({ type: "muted", muted: nextMuted });

    if (nextMuted || !activeRef.current) {
      return;
    }

    // Unmute must never tear down the capture or the session. If a turn is
    // still in flight, `resumeListening` reopens the microphone when that turn
    // finishes; opening it now would record the interviewer's own reply.
    if (turnRef.current) {
      return;
    }

    capture?.setListening(true);
    dispatch({ type: "phase", phase: "listening" });
  }, [dispatch]);

  const changeSilence = useCallback(
    (milliseconds: number) => {
      captureRef.current?.setSilenceDurationMs(milliseconds);
      dispatch({ type: "silence", milliseconds });
    },
    [dispatch],
  );

  return { startSession, resumeLiveSession, submitText, requestEnd, repeatQuestion, endSession, toggleMute, changeSilence, activeRef };
}