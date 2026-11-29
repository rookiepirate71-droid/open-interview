import { useEffect, useRef, useState } from "react";
import type { DesktopApi } from "../../../../../packages/shared/src/desktopApi";
import { reportToJson, reportToMarkdown } from "../../../../../packages/shared/src/reportExport";
import { strings } from "../ui/strings";
import { sessionUsedSpeech } from "../ui/reportAudio";
import { Button, Chip, DefinitionRow, Field, Notice, Panel, Placeholder } from "../ui/components";
import { useStore } from "../ui/storeContext";

function safeFilename(role: string, extension: string): string {
  const base = role.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${base || "interview"}-report.${extension}`;
}

export function ReportScreen({ api }: { api: DesktopApi }) {
  const { state, dispatch } = useStore();
  const report = state.report;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [exportNote, setExportNote] = useState<string | undefined>();
  const [feedback, setFeedback] = useState<"yes" | "no" | undefined>();
  const [feedbackText, setFeedbackText] = useState("");
  const [feedbackNote, setFeedbackNote] = useState<string | undefined>();
  const [rescoreNote, setRescoreNote] = useState<string | undefined>();
  const [rescoring, setRescoring] = useState(false);

  // The interview screen hands over to this one, so the heading takes focus:
  // a screen reader lands on the report rather than back at the top of the nav.
  useEffect(() => {
    headingRef.current?.focus();
  }, [report]);

  if (!report) {
    return (
      <div className="screen">
        <header className="screen-head">
          <h1>{strings.report.title}</h1>
        </header>
        <p className="muted">{strings.report.noReport}</p>
      </div>
    );
  }

  async function exportReport(format: "markdown" | "json") {    if (!report) {
      return;
    }
    const content =
      format === "json"
        ? reportToJson(report)
        : reportToMarkdown(
            report,
            state.transcript.map((line) => ({ role: line.role, text: line.text })),
          );
    const filename = safeFilename(report.role, format === "json" ? "json" : "md");
    try {
      const saved = await api.saveReportExport({ filename, content });
      setExportNote(
        saved ? `Saved to ${saved}` : "Export cancelled.",
      );
    } catch (error) {
      setExportNote(
        error instanceof Error ? error.message : "The report could not be exported.",
      );
    }
  }

  function submitFeedback() {
    try {
      window.localStorage.setItem(
        "open-interview.feedback",
        JSON.stringify({
          helpful: feedback,
          comment: feedbackText.trim(),
          role: report?.role,
          at: new Date().toISOString(),
        }),
      );
      setFeedbackNote("Feedback saved on this device. It is not sent anywhere.");
    } catch {
      setFeedbackNote("This device could not store the feedback.");
    }
  }

  async function rescore() {
    if (!state.viewingSessionId || !state.selectedModel) return;
    setRescoring(true);
    setRescoreNote("Re-scoring on this device…");
    try {
      const session = await api.rescoreSession(
        state.viewingSessionId,
        state.selectedModel,
      );
      dispatch({ type: "viewSession", session });
      setRescoreNote(`Re-scored with ${state.selectedModel}.`);
    } catch (error) {
      setRescoreNote(
        error instanceof Error ? error.message : "The interview could not be re-scored.",
      );
    } finally {
      setRescoring(false);
    }
  }

  const unscoredReason = (competencyId: string) =>
    report.unscored?.find((entry) => entry.competencyId === competencyId)?.reason;
  // A text interview measured no audio, so it must not report a level as if it
  // had. A reopened session is identified by its audit; a live report has no
  // metrics at all.
  const sessionSpoke = sessionUsedSpeech(state.routeAudit);

  return (
    <div className="screen">
      <header className="screen-head">
        <p className="eyebrow">{strings.report.title}</p>
        <h1 tabIndex={-1} ref={headingRef}>
          {report.role}
          {report.overall !== undefined && (
            <span className="headline-score">
              {report.overall}
              <span className="headline-scale">/5</span>
            </span>
          )}
        </h1>
        <p className="report-summary">{report.summary}</p>
        <Notice>{strings.report.decisionSupport}</Notice>
        <Notice tone="info">
          Compare scores only within the same evaluator model. This report used{" "}
          {report.evaluatorModel ?? "an unrecorded evaluator"}.
        </Notice>
        {state.practice && (
          <Notice tone="info">
            This was a practice run. It is shown here but was not saved to the
            interview library.
          </Notice>
        )}
      </header>

      <Panel title="What happens next">
        <p>
          A person reviews this report against the role. The app does not make a
          hiring decision and does not rank you against anyone else.
        </p>
        <p className="muted">
          {state.workspace?.supportEmail
            ? `Questions? Contact ${state.workspace.supportEmail}.`
            : "Questions? Ask your administrator for the support contact."}
        </p>
      </Panel>

      <Panel title="Was this interview experience clear?">
        <div className="button-row">
          <Button
            variant={feedback === "yes" ? "primary" : "secondary"}
            onClick={() => setFeedback("yes")}
          >
            Yes
          </Button>
          <Button
            variant={feedback === "no" ? "primary" : "secondary"}
            onClick={() => setFeedback("no")}
          >
            No
          </Button>
        </div>
        <Field
          label="ANYTHING ELSE?"
          htmlFor="feedback-text"
          hint="Saved on this device only. It is not sent to the company."
        >
          <textarea
            id="feedback-text"
            className="input"
            dir="auto"
            rows={3}
            value={feedbackText}
            onChange={(event) => setFeedbackText(event.target.value)}
          />
        </Field>
        <Button
          onClick={submitFeedback}
          disabled={feedback === undefined && !feedbackText.trim()}
        >
          Save feedback
        </Button>
        {feedbackNote && <Notice tone="info">{feedbackNote}</Notice>}
      </Panel>

      <Panel title="What produced this">
        <dl className="definitions">
          <DefinitionRow term="Seniority" detail={report.seniority?.band ?? report.level} />
          {report.profile && (
            <DefinitionRow
              term="Profile"
              detail={`${report.profile.id} v${report.profile.version} · confidence ${Math.round(
                (report.profile.confidence ?? 0) * 100,
              )}%${report.profile.overridden ? " · overridden by hand" : ""}`}
            />
          )}
          <DefinitionRow
            term="Evaluator model"
            detail={report.evaluatorModel ?? "not recorded"}
          />
          <DefinitionRow
            term="Rubric version"
            detail={report.rubricVersionId ? report.rubricVersionId.slice(0, 8) : "in memory"}
          />
          <DefinitionRow
            term="Coverage"
            detail={`${report.competencies.filter((entry) => entry.covered).length} of ${
              report.competencies.length
            } competencies covered`}
          />
        </dl>
      </Panel>

      {state.viewingSessionId && (
        <Panel title="Re-score on this device">
          <p className="muted">
            The answers are stored with the interview, so it can be re-scored
            later on the selected local model without the original audio.
          </p>
          <Button
            onClick={() => void rescore()}
            disabled={rescoring || !state.selectedModel}
          >
            {rescoring ? "Re-scoring…" : `Re-score with ${state.selectedModel || "a model"}`}
          </Button>
          {rescoreNote && <Notice tone="info">{rescoreNote}</Notice>}
        </Panel>
      )}

      <Panel title="Provider audit">
        {state.routeAudit && state.routeAudit.length > 0 ? (
          <>
            <p className="muted">
              {state.routeAudit.some((entry) => entry.location === "cloud")
                ? "This session used an external provider. The stages are listed below."
                : "This session stayed on this device."}
            </p>
            <dl className="definitions">
              {state.routeAudit.map((entry, index) => (
                <DefinitionRow
                  key={`${entry.role}-${entry.providerId}-${index}`}
                  term={`${entry.role.toUpperCase()} · ${entry.location}`}
                  detail={`${entry.providerId}${entry.model ? ` · ${entry.model}` : ""}${
                    entry.engine ? ` · ${entry.engine}` : ""
                  }${entry.seed !== undefined ? ` · seed ${entry.seed}` : ""}${
                    entry.parameters
                      ? ` · ${Object.entries(entry.parameters)
                          .map(([key, value]) => `${key}=${String(value)}`)
                          .join(",")}`
                      : ""
                  } · ${Math.round(
                    entry.durationMs,
                  )} ms · ${entry.outcome}`}
                />
              ))}
            </dl>
          </>
        ) : (
          <p className="muted">
            No per-stage audit was recorded for this session. New interviews
            record one.
          </p>
        )}
      </Panel>

      {state.metrics && (
        <Panel title="Session metrics">
          <dl className="definitions">
            {sessionSpoke !== false && (
              <DefinitionRow
                term="Audio level"
                detail={`peak ${state.metrics.audioLevelPeak} · average ${state.metrics.audioLevelAverage}`}
              />
            )}
            <DefinitionRow
              term="Device changes"
              detail={`${state.metrics.deviceChanges} · ${state.metrics.reconnects} reconnect(s)`}
            />
            <DefinitionRow
              term="Turns"
              detail={`${state.metrics.turnCount} completed · ${state.metrics.droppedTurns} dropped`}
            />
            <DefinitionRow
              term="Turn latency"
              detail={
                state.metrics.turnLatencyP50Ms !== undefined
                  ? `p50 ${state.metrics.turnLatencyP50Ms} ms · p95 ${state.metrics.turnLatencyP95Ms ?? "—"} ms`
                  : "not measured"
              }
            />
          </dl>
          <p className="muted">
            These are client-side measurements only; no audio was stored.
          </p>
        </Panel>
      )}

      <Panel title="Competencies">
        <ul className="list">
          {report.competencies.map((score) => (
            <li key={score.competencyId} className="report-item">
              <div className="item-head">
                <span className="item-title">{score.competencyName}</span>
                <Chip
                  label={
                    score.verdict
                      ? `${score.verdict.level}/5 · ${score.weight}% weight`
                      : unscoredReason(score.competencyId)
                        ? "Not scored"
                        : strings.report.notCovered
                  }
                  tone={score.verdict ? "live" : "pending"}
                />
              </div>
              {score.verdict ? (
                <>
                  <p className="muted">{score.verdict.rationale}</p>
                  {score.anchor && (
                    <p className="anchor">
                      {strings.report.anchor} {score.verdict.level}: {score.anchor}
                    </p>
                  )}
                  <div className="evidence">
                    <p className="evidence-label">{strings.report.evidence}</p>
                    <ul>
                      {score.verdict.evidence.map((phrase) => (
                        <li key={phrase}>“{phrase}”</li>
                      ))}
                    </ul>
                  </div>
                </>
              ) : (
                <p className="muted">
                  {unscoredReason(score.competencyId)
                    ? "The local model could not score this competency, so it carries no score."
                    : "The interview never reached this competency, so it carries no score."}
                </p>
              )}
            </li>
          ))}
        </ul>
        {report.unscored && report.unscored.length > 0 && (
          <Notice tone="warn">
            The local model could not score{" "}
            {report.unscored.map((entry) => entry.competencyId).join(", ")}. The rest
            of the report is unaffected.
          </Notice>
        )}
        {report.uncoveredMustCover.length > 0 && (
          <Notice tone="warn">
            Required but never covered: {report.uncoveredMustCover.join(", ")}
          </Notice>
        )}
      </Panel>

      <Panel title="Transcript">
        {state.transcript.length === 0 ? (
          <p className="muted">No transcript was kept for this session.</p>
        ) : (
          <ol className="transcript-list">
            {state.transcript.map((line) => (
              <li key={line.id} className={`transcript-line is-${line.role}`}>
                <span className="transcript-role">
                  {line.role === "interviewer"
                    ? strings.speaker.interviewer
                    : strings.speaker.candidate}
                </span>
                <span className="transcript-text">{line.text}</span>
              </li>
            ))}
          </ol>
        )}
      </Panel>

      <Panel title="Export">
        <div className="chip-row">
          <Button variant="secondary" onClick={() => void exportReport("markdown")}>
            Export Markdown
          </Button>
          <Button variant="secondary" onClick={() => void exportReport("json")}>
            Export JSON
          </Button>
        </div>
        {exportNote && <p className="muted">{exportNote}</p>}
        <Placeholder
          title="Re-score"
          why="Re-scoring recomputes every score from the stored transcript with one chosen model. The transcript is now saved with each session, so this needs the evaluator re-run wired to a stored session."
          blueprint="sections 4.4 and 24.3"
        />
      </Panel>
    </div>
  );
}