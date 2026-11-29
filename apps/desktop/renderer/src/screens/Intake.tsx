import { useEffect, useRef, useState } from "react";
import type {
  DesktopApi,
  ExtractionProgress,
} from "../../../../../packages/shared/src/desktopApi";
import type { Competency } from "../../../../../packages/shared/src/rubric";
import type { SeniorityBand } from "../../../../../packages/shared/src/seniority";
import {
  canAddCompetency,
  fromDraft,
  scoreLevels,
  toDraft,
  toggleDropped,
  type CompetencyDraft,
} from "./intake/competencyDraft";
import {
  appendCompetency,
  applyCompetencyEdit,
  planSave,
} from "./intake/rubricEdits";
import {
  Button,
  Chip,
  DefinitionRow,
  Field,
  Notice,
  Panel,
} from "../ui/components";
import { useStore } from "../ui/storeContext";

const seniorityOptions: Array<{ value: SeniorityBand; label: string }> = [
  { value: "intern", label: "Intern" },
  { value: "fresher", label: "Fresher or new graduate" },
  { value: "junior", label: "Junior" },
  { value: "mid", label: "Mid" },
  { value: "senior", label: "Senior" },
  { value: "staff", label: "Staff or principal" },
];

export function IntakeScreen({ api }: { api: DesktopApi }) {
  const { state, dispatch } = useStore();
  const [text, setText] = useState("");
  const [profileId, setProfileId] = useState<string | undefined>(undefined);
  const [seniorityBand, setSeniorityBand] = useState<SeniorityBand | undefined>(undefined);
  const [dropped, setDropped] = useState<string[]>([]);
  const [added, setAdded] = useState<Competency[]>([]);
  const [editError, setEditError] = useState<string | undefined>();
  const [extractionProgress, setExtractionProgress] =
    useState<ExtractionProgress | undefined>();
  const extractionRequestRef = useRef<string | null>(null);
  const cancelRequestedRef = useRef<string | null>(null);
  const mountedRef = useRef(false);

  useEffect(
    () => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        const requestId = extractionRequestRef.current;
        if (requestId) {
          cancelRequestedRef.current = requestId;
          extractionRequestRef.current = null;
          void api.cancelExtraction(requestId).catch(() => undefined);
        }
      };
    },
    [api],
  );

  const draft = state.draft;
  const classification = draft?.classification ?? state.classification;

  function replaceCompetency(next: Competency) {
    if (!draft) {
      return;
    }
    const result = applyCompetencyEdit({
      rubric: draft.draft.rubric,
      added,
      next,
    });
    setEditError(result.error);
    if (result.error) {
      return;
    }
    setAdded((current) => [
      ...current.filter((entry) => entry.id !== next.id),
      next,
    ]);
    // A saved edit must survive into the draft itself so the review list and
    // the save path both see it.
    dispatch({
      type: "draft",
      draft: {
        ...draft,
        draft: { ...draft.draft, rubric: result.rubric },
      },
    });
  }

  function addCompetency() {
    if (!draft) {
      return;
    }
    const result = appendCompetency({ rubric: draft.draft.rubric, added });
    setAdded((current) => [...current, result.competency]);
    dispatch({
      type: "draft",
      draft: {
        ...draft,
        draft: { ...draft.draft, rubric: result.rubric },
      },
    });
    // A blank competency cannot pass validation, so open it for editing right
    // away rather than letting the user save an invalid rubric.
    setEditError(result.error);
  }

  async function classify() {
    if (!text.trim()) {
      dispatch({ type: "notice", notice: "Paste a job description first." });
      return;
    }
    dispatch({ type: "busy", busy: true });
    dispatch({ type: "notice", notice: undefined });
    try {
      const result = await api.classify(text);
      dispatch({ type: "classification", classification: result });
      setSeniorityBand(result.seniority.band);
      setProfileId(undefined);
    } catch (error) {
      dispatch({
        type: "error",
        error: error instanceof Error ? error.message : "Could not read that posting.",
      });
    } finally {
      dispatch({ type: "busy", busy: false });
    }
  }

  async function extract() {
    if (!text.trim()) {
      dispatch({ type: "notice", notice: "Paste a job description first." });
      return;
    }
    if (!state.selectedModel) {
      dispatch({ type: "notice", notice: "Choose a local model on Home first." });
      return;
    }
    const requestId = crypto.randomUUID();
    extractionRequestRef.current = requestId;
    cancelRequestedRef.current = null;
    setExtractionProgress({
      requestId,
      phase: "finding-competencies",
      completed: 0,
      total: 0,
      state: "waiting",
    });
    dispatch({ type: "busy", busy: true });
    dispatch({ type: "notice", notice: undefined });
    dispatch({ type: "clearError" });
    try {
      const result = await api.extract({
        text,
        model: state.selectedModel,
        ...(profileId ? { profileId } : {}),
        ...(seniorityBand ? { seniorityBand } : {}),
      }, requestId, (progress) => {
        if (mountedRef.current && extractionRequestRef.current === requestId) {
          setExtractionProgress(progress);
        }
      });
      setDropped([]);
      dispatch({ type: "draft", draft: result });
      dispatch({ type: "classification", classification: result.classification });
    } catch (error) {
      if (cancelRequestedRef.current === requestId) {
        if (mountedRef.current) {
          dispatch({
            type: "notice",
            notice: "Rubric build cancelled. No partial rubric was saved.",
          });
        }
      } else {
        dispatch({
          type: "error",
          error:
            error instanceof Error
              ? error.message
              : "Could not build a rubric from that posting.",
        });
      }
    } finally {
      if (extractionRequestRef.current === requestId) {
        extractionRequestRef.current = null;
        if (mountedRef.current) setExtractionProgress(undefined);
      }
      if (cancelRequestedRef.current === requestId) {
        cancelRequestedRef.current = null;
      }
      dispatch({ type: "busy", busy: false });
    }
  }

  function cancelExtraction() {
    const requestId = extractionRequestRef.current;
    if (!requestId) return;
    cancelRequestedRef.current = requestId;
    void api.cancelExtraction(requestId).then((cancelled) => {
      if (!cancelled && cancelRequestedRef.current === requestId) {
        cancelRequestedRef.current = null;
      }
    }).catch((error: unknown) => {
      if (cancelRequestedRef.current === requestId) {
        cancelRequestedRef.current = null;
        dispatch({
          type: "error",
          error: error instanceof Error ? error.message : "Could not cancel rubric building.",
        });
      }
    });
  }

  function extractionStatus(progress: ExtractionProgress): string {
    const unit =
      progress.phase === "finding-competencies" ? "job-description sections" : "competencies";
    const stage =
      progress.phase === "finding-competencies"
        ? "Finding competencies"
        : "Writing interview questions and score anchors";
    const count = progress.total > 0
      ? ` ${progress.completed} of ${progress.total} ${unit} complete.`
      : "";
    return progress.state === "generating"
      ? `${stage}.${count} Ollama is generating locally; this can take a few minutes.`
      : `${stage}.${count} Waiting for Ollama to load or start the next response.`;
  }

  async function upload() {
    dispatch({ type: "busy", busy: true });
    dispatch({ type: "notice", notice: undefined });
    try {
      const document = await api.readJobDescriptionFile();
      if (document) {
        // The loaded text replaces the box, so what is about to be extracted is
        // always what the candidate can see and edit.
        setText(document.text);
        dispatch({
          type: "notice",
          notice: `Loaded ${document.filename}. Check the text below, then build the rubric.`,
        });
      }
    } catch (error) {
      dispatch({
        type: "error",
        error:
          error instanceof Error
            ? error.message
            : "That file could not be read. Paste the posting instead.",
      });
    } finally {
      dispatch({ type: "busy", busy: false });
    }
  }

  async function saveAndApprove() {
    if (!draft) {
      return;
    }
    dispatch({ type: "busy", busy: true });
    try {
      const plan = planSave({ draft, dropped });
      if (!plan.ok) {
        setEditError(plan.error);
        dispatch({ type: "error", error: plan.error });
        return;
      }
      const saved = await api.saveRubric(plan.input);
      await api.approveRubric(saved.id);
      dispatch({ type: "draft", draft: undefined });
      dispatch({ type: "approved", versionId: saved.id });
      dispatch({
        type: "notice",
        notice: "Rubric approved. Start the interview from Home.",
      });
      dispatch({ type: "screen", screen: "home" });
    } catch (error) {
      dispatch({
        type: "error",
        error: error instanceof Error ? error.message : "Could not save that rubric.",
      });
    } finally {
      dispatch({ type: "busy", busy: false });
    }
  }

  return (
    <div className="screen">
      <header className="screen-head">
        <p className="eyebrow">Rubric from a job description</p>
        <h1>What is this role?</h1>
        <p className="muted">
          The rubric is built on this device. Every competency keeps the sentence
          it came from, and nothing is used until you approve it.
        </p>
      </header>

      <Field
        label="JOB DESCRIPTION"
        htmlFor="jd-input"
        hint="Paste the whole posting, or upload a PDF, Word, Markdown or text file."
      >
        <textarea dir="auto"
          id="jd-input"
          className="textarea"
          rows={12}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Senior Backend Engineer&#10;&#10;Responsibilities&#10;- Design APIs…"
        />
      </Field>

      <div className="button-row">
        <Button variant="secondary" onClick={() => void upload()} disabled={state.busy}>
          Upload a file
        </Button>
      </div>

      <div className="button-row">
        <Button onClick={() => void classify()} disabled={state.busy}>
          Detect role
        </Button>
        <Button
          variant="primary"
          onClick={() => void extract()}
          disabled={state.busy}
        >
          {state.busy ? "Working locally…" : "Build rubric"}
        </Button>
      </div>

      {extractionProgress && (
        <Panel
          title="Building rubric"
          actions={
            <Button variant="quiet" onClick={cancelExtraction}>
              Cancel
            </Button>
          }
        >
          <p className="muted" role="status" aria-live="polite">
            {extractionStatus(extractionProgress)}
          </p>
          {extractionProgress.total > 0 && (
            <progress
              className="extraction-progress"
              aria-label="Rubric build progress"
              max={extractionProgress.total}
              value={
                extractionProgress.state === "waiting"
                  ? extractionProgress.completed
                  : undefined
              }
            />
          )}
        </Panel>
      )}

      {classification && (
        <Panel
          title="Detected plan"
          actions={
            <Chip
              label={classification.needsConfirmation ? "confirm this" : "confident"}
              tone={classification.needsConfirmation ? "warn" : "live"}
            />
          }
        >
          <dl className="definitions">
            <DefinitionRow
              term="Archetype"
              detail={`${classification.archetype.name} · confidence ${Math.round(
                classification.confidence * 100,
              )}%`}
            />
            <DefinitionRow term="Title" detail={classification.title || "unknown"} />
            <DefinitionRow
              term="Seniority"
              detail={
                classification.seniority.yearsMin
                  ? `${classification.seniority.band} · asks for ${classification.seniority.yearsMin}+ years`
                  : classification.seniority.band
              }
            />
          </dl>
          {classification.archetype.evidence.length > 0 && (
            <p className="muted">
              Matched: {classification.archetype.evidence.join(", ")}
            </p>
          )}

          <Field label="ARCHETYPE" htmlFor="profile-select">
            <select
              id="profile-select"
              value={profileId ?? classification.archetype.profileId}
              onChange={(event) => setProfileId(event.target.value)}
            >
              {(state.workspace?.profiles ?? []).map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.name}
                  {profile.fallback ? " (fallback)" : ""}
                </option>
              ))}
            </select>
          </Field>

          <Field label="SENIORITY" htmlFor="seniority-select">
            <select
              id="seniority-select"
              value={seniorityBand ?? classification.seniority.band}
              onChange={(event) =>
                setSeniorityBand(event.target.value as SeniorityBand)
              }
            >
              {seniorityOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </Field>

          {classification.alternatives.length > 0 && (
            <div className="alternatives">
              <p className="muted">Other archetypes this posting matched:</p>
              <ul className="list">
                {classification.alternatives.map((entry) => (
                  <li key={entry.profileId} className="list-item">
                    <div>
                      <span className="item-title">{entry.name}</span>
                      <span className="item-detail">{entry.evidence.join(", ")}</span>
                    </div>
                    <Button onClick={() => setProfileId(entry.profileId)}>Use this</Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      )}

      {draft && (
        <Panel
          title="Review the rubric"
          actions={
            <Chip
              label={`${draft.draft.rubric.competencies.length} competencies`}
              tone="neutral"
            />
          }
        >
          <dl className="definitions">
            <DefinitionRow term="Role" detail={draft.draft.rubric.role} />
            <DefinitionRow term="Duration" detail={`${draft.plan.minutes} minutes`} />
            <DefinitionRow
              term="Rounds"
              detail={
                draft.plan.rounds.length > 0
                  ? draft.plan.rounds
                      .map((round) => `${round.id} (${round.minutes}m)`)
                      .join(" → ")
                  : "no rounds defined in this profile"
              }
            />
            <DefinitionRow
              term="Depth"
              detail={`${draft.plan.followupsPerCompetency} follow-up(s), ${draft.plan.seedDifficulty} seed questions`}
            />
          </dl>
          {draft.plan.notes.map((note) => (
            <Notice key={note}>{note}</Notice>
          ))}

          <ul className="list competency-list">
            {draft.draft.rubric.competencies.map((competency) => {
              const source = draft.draft.sources.find(
                (entry) => entry.competencyId === competency.id,
              );
              const isDropped = dropped.includes(competency.id);
              return (
                <li
                  key={competency.id}
                  className={isDropped ? "competency is-dropped" : "competency"}
                >
                  <CompetencyReview
                    competency={competency}
                    sourceText={source?.spanText}
                    onToggle={() =>
                      setDropped((current) =>
                        toggleDropped(current, competency.id),
                      )
                    }
                    onReplace={replaceCompetency}
                  />
                </li>
              );
            })}
          </ul>

          {draft.issues.length > 0 && (
            <details className="disclosure">
              <summary>
                {draft.issues.length} issue{draft.issues.length === 1 ? "" : "s"} to
                review
              </summary>
              <ul>
                {draft.issues.map((issue) => (
                  <li key={`${issue.code}-${issue.message}`}>
                    <strong>{issue.code}</strong>: {issue.message}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {draft.dropped.length > 0 && (
            <details className="disclosure">
              <summary>{draft.dropped.length} dropped automatically</summary>
              <ul>
                {draft.dropped.map((entry) => (
                  <li key={`${entry.name}-${entry.reason}`}>
                    {entry.name} — {entry.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}

          <div className="button-row">
            <Button
              variant="secondary"
              onClick={addCompetency}
              disabled={!canAddCompetency(draft.draft.rubric, dropped)}
            >
              Add a competency
            </Button>
          </div>

          {editError && <Notice tone="warn">{editError}</Notice>}

          <div className="button-row">
            <Button onClick={() => dispatch({ type: "draft", draft: undefined })}>
              Discard
            </Button>
            <Button
              variant="primary"
              disabled={
                state.busy ||
                editError !== undefined ||
                draft.draft.rubric.competencies.length - dropped.length === 0
              }
              onClick={() => void saveAndApprove()}
            >
              Save and approve
            </Button>
          </div>
        </Panel>
      )}

      {state.notice && <Notice>{state.notice}</Notice>}
      {state.error && <Notice tone="error">{state.error}</Notice>}
    </div>
  );
}

function CompetencyReview({
  competency,
  sourceText,
  onToggle,
  onReplace,
}: {
  competency: Competency;
  sourceText?: string;
  onToggle: () => void;
  onReplace: (next: Competency) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<CompetencyDraft>(() => toDraft(competency));

  function commit() {
    onReplace(fromDraft(competency, draft));
    setEditing(false);
  }

  return (
    <div>
      <div className="item-head">
        <span className="item-title">{competency.name}</span>
        <span className="item-detail">
          {competency.weight}%{competency.required ? " · required" : ""}
          {competency.inferred ? " · inferred" : ""}
        </span>
      </div>
      {sourceText ? (
        <p className="quote">“{sourceText}”</p>
      ) : (
        <p className="quote is-inferred">
          from the interview profile, not the posting
        </p>
      )}

      {!editing ? (
        <div className="button-row compact">
          <Button variant="quiet" onClick={onToggle} ariaLabel={`Remove ${competency.name}`}>
            Drop
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setDraft(toDraft(competency));
              setEditing(true);
            }}
            ariaLabel={`Edit ${competency.name}`}
          >
            Edit
          </Button>
        </div>
      ) : (
        <div className="editor">
          <Field label="NAME" htmlFor={`name-${competency.id}`}>
            <input
              id={`name-${competency.id}`}
              value={draft.name}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </Field>
          <Field label="WEIGHT (%)" htmlFor={`weight-${competency.id}`}>
            <input
              id={`weight-${competency.id}`}
              type="number"
              min={0}
              max={100}
              value={draft.weight}
              onChange={(event) => setDraft({ ...draft, weight: event.target.value })}
            />
          </Field>
          <Field
            label="SIGNALS (ONE PER LINE, 3 TO 5)"
            htmlFor={`signals-${competency.id}`}
            hint="What to listen for in an answer."
          >
            <textarea dir="auto"
              id={`signals-${competency.id}`}
              className="textarea"
              rows={5}
              value={draft.signals}
              onChange={(event) => setDraft({ ...draft, signals: event.target.value })}
            />
          </Field>
          <Field
            label="QUESTIONS (ONE PER LINE, AT LEAST 2)"
            htmlFor={`questions-${competency.id}`}
          >
            <textarea dir="auto"
              id={`questions-${competency.id}`}
              className="textarea"
              rows={4}
              value={draft.questions}
              onChange={(event) => setDraft({ ...draft, questions: event.target.value })}
            />
          </Field>
          <Field
            label="FOLLOW-UP HINTS (ONE PER LINE, OPTIONAL)"
            htmlFor={`followups-${competency.id}`}
          >
            <textarea dir="auto"
              id={`followups-${competency.id}`}
              className="textarea"
              rows={3}
              value={draft.followups}
              onChange={(event) => setDraft({ ...draft, followups: event.target.value })}
            />
          </Field>
          {scoreLevels.map((level) => (
            <Field
              key={level}
              label={`ANCHOR ${level}`}
              htmlFor={`anchor-${competency.id}-${level}`}
            >
              <input
                id={`anchor-${competency.id}-${level}`}
                value={draft.anchors[level]}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    anchors: { ...draft.anchors, [level]: event.target.value },
                  })
                }
              />
            </Field>
          ))}
          <div className="button-row compact">
            <Button variant="primary" onClick={commit} ariaLabel={`Save ${competency.name}`}>
              Save changes
            </Button>
            <Button
              variant="quiet"
              onClick={() => setEditing(false)}
              ariaLabel={`Cancel editing ${competency.name}`}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
