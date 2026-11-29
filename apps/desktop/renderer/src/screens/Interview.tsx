import { useEffect, useRef, useState } from "react";
import type { DesktopApi } from "../../../../../packages/shared/src/desktopApi";
import { strings, remainingLabel } from "../ui/strings";
import { Button, Chip, DefinitionRow, Field, Notice, Panel, Placeholder } from "../ui/components";
import { Presence, StatusLine } from "../ui/Presence";
import { remainingMs, roundSteps } from "../ui/store";
import { useStore } from "../ui/storeContext";
import { isTextEntry, planAnswerFocus } from "../ui/answerFocus";
import { shouldSendOnEnter } from "../ui/answerEntry";
import { showsLiveCaptions } from "../ui/announcements";
import type { useVoiceSession } from "../ui/useVoiceSession";

const silenceOptions = [
  { value: 500, label: "0.5 seconds" },
  { value: 1_000, label: "1 second" },
  { value: 2_000, label: "2 seconds" },
];

export function InterviewScreen({
  api,
  session,
}: {
  api: DesktopApi;
  session: ReturnType<typeof useVoiceSession>;
}) {
  const { state, dispatch } = useStore();
  const [typed, setTyped] = useState("");
  const [supportNote, setSupportNote] = useState<string | undefined>();
  const [idlePrompt, setIdlePrompt] = useState(false);
  const [idleReset, setIdleReset] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const answerTextareaRef = useRef<HTMLTextAreaElement>(null);
  const answerInputRef = useRef<HTMLInputElement>(null);
  const previousPhaseRef = useRef(state.phase);
  const sessionLive = state.startedAtMs !== undefined && state.finishedAtMs === undefined;
  // A text interview has no microphone to report on, mute, or tune, so those
  // controls are removed rather than disabled: a disabled mute button would
  // still claim a microphone exists.
  const textMode = state.interviewMode === "text";

  // The interview screen hands the turn back after every typed answer. Sending
  // clears the box, which disables the Send button that had focus, so without
  // this focus falls to the document body and a keyboard-only candidate tabs
  // through the whole page again for the next answer.
  useEffect(() => {
    const from = previousPhaseRef.current;
    previousPhaseRef.current = state.phase;
    const decision = planAnswerFocus({
      mode: state.interviewMode,
      from,
      to: state.phase,
      inputEnabled: sessionLive,
      activeElementIsTextEntry: isTextEntry(document.activeElement),
    });
    if (decision === "focus") {
      (answerTextareaRef.current ?? answerInputRef.current)?.focus();
    }
  }, [state.phase, state.interviewMode, sessionLive]);

  async function sendTyped() {
    const answer = typed.trim();
    if (!answer) {
      return;
    }
    // The answer is only cleared once the main process has taken it, so a
    // failed turn does not silently discard what was typed.
    if (await session.submitText(answer)) {
      setTyped("");
    }
  }

  useEffect(() => {
    if (!sessionLive) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [sessionLive]);

  useEffect(() => {
    if (!sessionLive || state.idleTimeoutMinutes <= 0) return;
    setIdlePrompt(false);
    const timer = window.setTimeout(
      () => setIdlePrompt(true),
      state.idleTimeoutMinutes * 60_000,
    );
    return () => window.clearTimeout(timer);
  }, [
    sessionLive,
    state.idleTimeoutMinutes,
    state.transcript.length,
    state.phase,
    idleReset,
  ]);

  const remaining = remainingMs(state, now);
  const elapsedMinutes =
    state.startedAtMs === undefined ? 0 : (now - state.startedAtMs) / 60_000;
  const planRounds = state.draft?.plan.rounds ?? [];
  const steps = roundSteps(planRounds, elapsedMinutes);
  const currentRound = steps.find((step) => step.state === "current");
  // The capture is only open while it is recording, so the chip reports the
  // microphone as live only in that phase rather than whenever it is unmuted.
  const micListening = sessionLive && state.phase === "listening";
  const micLabel = state.muted
    ? "Microphone off"
    : micListening
      ? "Microphone recording"
      : "Microphone idle";

  async function requestHuman() {
    try {
      await api.requestHumanSupport(state.viewingSessionId);
      setSupportNote(
        state.workspace?.supportEmail
          ? `Opened a message to ${state.workspace.supportEmail}. The interview stays open.`
          : "A support message was opened. The interview stays open.",
      );
    } catch (error) {
      setSupportNote(
        error instanceof Error
          ? error.message
          : "No support contact is configured for this workspace.",
      );
    }
  }

  return (
    <div className="screen screen-interview">
      <h1 className="sr-only">Interview</h1>
      <div className="interview-stage">
        <Presence />
        <StatusLine />
        <div className="interview-meta">
          <Chip
            label={textMode ? strings.interview.textModeChip : micLabel}
            tone={textMode ? "neutral" : state.muted ? "warn" : micListening ? "live" : "neutral"}
            title={
              textMode
                ? "This interview takes typed answers; the microphone is never opened"
                : "The microphone is only open while recording an answer"
            }
          />
          <Chip
            label={state.selectedBrainProviderId ? "Cloud brain" : "Local brain"}
            tone="neutral"
            title="The reasoning brain is chosen on Home"
          />
          {state.showTimer && remaining !== undefined && (
            <span className="timer" aria-live="off">
              {strings.interview.timeRemaining} {remainingLabel(remaining)}
            </span>
          )}
          {currentRound && (
            <Chip
              label={`Round: ${currentRound.id}`}
              tone="live"
              title={`${currentRound.style} · ${currentRound.minutes} minutes planned for this round`}
            />
          )}
          {state.activeRubric?.rubric.seniority && (
            <Chip
              label={`${state.activeRubric.rubric.role} · ${state.activeRubric.rubric.seniority.band}`}
              tone="neutral"
            />
          )}
        </div>
      </div>

      <section
        className="transcript"
        aria-label={strings.interview.transcript}
        // The live region belongs on the section, not on the list: `role="log"`
        // on an `<ol>` replaces its list semantics, which leaves every
        // transcript line as an `<li>` with no list around it (axe `listitem`).
        role="log"
        aria-relevant="additions"
      >
        {state.transcript.length === 0 ? (
          <p className="muted">The interview has not started yet.</p>
        ) : (
          <ol className="transcript-list">
            {state.transcript.map((line) => (
              <li key={line.id} className={`transcript-line is-${line.role}`}>
                <span className="transcript-role">
                  {line.role === "interviewer"
                    ? strings.speaker.interviewer
                    : strings.speaker.candidate}
                </span>
                <span className="transcript-text" dir="auto">{line.text}</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {showsLiveCaptions(state.interviewMode, state.captions) && (
        <section className="captions" aria-live="polite" aria-label={strings.interview.captions}>
          <span className="transcript-role">{strings.speaker.interviewer}</span>
          <p>{state.caption ?? "…"}</p>
        </section>
      )}

      {state.degraded && <Notice tone="warn">{state.degraded}</Notice>}
      {idlePrompt && (
        <Notice tone="warn">
          There has been no answer for {state.idleTimeoutMinutes} minutes. Are
          you still there?
          <span className="button-row">
            <Button
              onClick={() => {
                setIdlePrompt(false);
                setIdleReset((value) => value + 1);
              }}
            >
              Continue
            </Button>
            <Button variant="secondary" onClick={session.requestEnd}>
              End interview
            </Button>
          </span>
        </Notice>
      )}
      {state.error && <Notice tone="error">{state.error}</Notice>}

      <div className="controls">
        {!textMode && (
          <Field label={strings.interview.sendAfterSilence} htmlFor="silence-select">
            <select
              id="silence-select"
              value={state.silenceDurationMs}
              onChange={(event) => session.changeSilence(Number(event.target.value))}
            >
              {silenceOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </Field>
        )}

        <div className="button-row">
          {!textMode && (
            <Button
              variant={state.muted ? "primary" : "secondary"}
              onClick={session.toggleMute}
              disabled={!sessionLive}
            >
              {state.muted ? strings.interview.unmute : strings.interview.mute}
            </Button>
          )}
          <Button
            variant="secondary"
            onClick={session.repeatQuestion}
            disabled={!sessionLive || state.phase === "thinking"}
          >
            Repeat question
          </Button>
          <Button variant="secondary" onClick={session.requestEnd}>
            {strings.interview.endInterview}
          </Button>
        </div>
      </div>

      {!textMode && <p className="muted">{strings.interview.askForHelp}</p>}

      <form
        className="text-fallback"
        onSubmit={(event) => {
          event.preventDefault();
          void sendTyped();
        }}
      >
        <Field
          label={textMode ? strings.interview.answerLabel : strings.interview.typeInstead}
          htmlFor="typed-answer"
          hint={textMode ? strings.interview.answerHint : undefined}
        >
          {textMode ? (
            // A typed interview answer is longer than one line, so the control
            // is a textarea: Shift+Enter writes a line, Enter sends, and a
            // screen reader announces a multi-line field rather than a
            // single-line one.
            <textarea
              id="typed-answer"
              ref={answerTextareaRef}
              className="input"
              dir="auto"
              rows={3}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              onKeyDown={(event) => {
                if (
                  shouldSendOnEnter({
                    key: event.key,
                    shiftKey: event.shiftKey,
                    isComposing: event.nativeEvent.isComposing,
                  })
                ) {
                  event.preventDefault();
                  void sendTyped();
                }
              }}
              placeholder={strings.interview.typePlaceholder}
              disabled={!sessionLive}
            />
          ) : (
            <input
              id="typed-answer"
              ref={answerInputRef}
              className="input"
              dir="auto"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              placeholder={strings.interview.typePlaceholder}
              disabled={!sessionLive}
            />
          )}
        </Field>
        <Button type="submit" disabled={!sessionLive || !typed.trim()}>
          {strings.interview.send}
        </Button>
      </form>

      {state.showTimer && steps.length > 0 && (
        <Panel title={strings.interview.roundTracker}>
          <ol className="round-tracker" aria-label={strings.interview.roundTracker}>
            {steps.map((step) => (
              <li
                key={step.id}
                className={`round-step is-${step.state}`}
                aria-current={step.state === "current" ? "step" : undefined}
              >
                <span className="round-name">{step.id}</span>
                <span className="round-meta">
                  {step.style} · {step.minutes} min
                </span>
                <span className="round-state">
                  {step.state === "current"
                    ? strings.interview.roundCurrent
                    : step.state === "done"
                      ? strings.interview.roundDone
                      : strings.interview.roundUpcoming}
                </span>
              </li>
            ))}
          </ol>
        </Panel>
      )}
      {state.showTimer && steps.length === 0 && sessionLive && (
        <p className="muted">{strings.interview.roundNoPlan}</p>
      )}

      <Panel title="Help and support">
        <p className="muted">
          {state.workspace?.supportEmail
            ? `Contact ${state.workspace.supportEmail} for help with this interview.`
            : "No support contact is configured for this workspace. Ask your administrator for help."}
        </p>
        <Button onClick={() => void requestHuman()} disabled={state.busy}>
          I need a human
        </Button>
        {supportNote && <Notice tone="info">{supportNote}</Notice>}
        <p className="muted">
          Leaving this screen does not end the interview; it stays resumable from
          the Interview screen.
        </p>
      </Panel>

      <Panel title="Local services">
        {state.stack ? (
          <dl className="definitions">
            {state.stack.services.map((service) => (
              <DefinitionRow
                key={service.service}
                term={service.service}
                detail={`${service.reachable ? "ready" : "down"} · ${service.latencyMs} ms`}
              />
            ))}
          </dl>
        ) : (
          <p className="muted">
            Run Setup → Backend to check the local services.
          </p>
        )}
        <p className="muted">
          These are the last detected states; the router fails over at the next
          turn boundary if a service stops.
        </p>
      </Panel>
      <Placeholder
        title="Live reviewer panel with coverage and scores"
        why="The candidate view is the default and shows no scores. A reviewer panel needs per-turn evaluations streaming over IPC, which is scheduled with the async evaluator."
        blueprint="sections 4.2 and 32.2"
      />

      {state.report && (
        <div className="button-row">
          <Button
            variant="primary"
            onClick={() => dispatch({ type: "screen", screen: "report" })}
          >
            See the report
          </Button>
        </div>
      )}
    </div>
  );
}