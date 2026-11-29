import { useEffect, useState } from "react";
import type { DesktopApi, ProviderProfileView } from "../../../../../packages/shared/src/desktopApi";
import {
  Button,
  Chip,
  DefinitionRow,
  Field,
  Notice,
  Panel,
} from "../ui/components";
import { strings } from "../ui/strings";
import { formatDateTime } from "../ui/format";
import { suggestTier } from "../../../../../packages/shared/src/deviceTier";
import { useStore } from "../ui/storeContext";

export function HomeScreen({
  api,
  onNewInterview,
}: {
  api: DesktopApi;
  onNewInterview: (
    rubricVersionId?: string,
    practice?: boolean,
    candidateBrief?: string,
  ) => void;
}) {
  const { state, dispatch } = useStore();
  const [candidateBrief, setCandidateBrief] = useState("");
  const [sessionPage, setSessionPage] = useState<{
    total: number;
    nextOffset: number | null;
  }>({ total: 0, nextOffset: null });
  const [providers, setProviders] = useState<ProviderProfileView[]>([]);
  const ollamaReady = state.models.length > 0;
  const approved = state.rubrics.filter((rubric) => rubric.approved);
  const tier = state.stack ? suggestTier(state.stack.device) : undefined;
  const belowMinimum = tier?.id === "unsupported";
  const practiceEnabled = state.workspace?.features.practiceMode !== false;
  const localOnly = state.workspace?.localOnly !== false;
  // The answer mode is fixed for the life of a session: changing it mid-interview
  // would change which devices the interview is allowed to touch while it runs.
  const sessionLive =
    state.startedAtMs !== undefined && state.finishedAtMs === undefined;
  const cloudBrains = localOnly
    ? []
    : providers.filter(
        (provider) =>
          provider.capabilities.llm && Boolean(provider.models.interviewer),
      );
  const selectedCloudBrain = cloudBrains.find(
    (provider) => provider.id === state.selectedBrainProviderId,
  );
  const brainLabel = selectedCloudBrain
    ? `${selectedCloudBrain.label} · ${selectedCloudBrain.models.interviewer}`
    : state.selectedModel || "none selected";

  useEffect(() => {
    let cancelled = false;
    void api
      .listProviders()
      .then((list) => {
        if (!cancelled) {
          setProviders(list);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProviders([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  async function refresh() {
    dispatch({ type: "busy", busy: true });
    try {
      const [models, workspace, rubrics, page] = await Promise.all([
        api.listModels(),
        api.getWorkspace(),
        api.listRubrics(),
        api.listSessions({ limit: 20 }),
      ]);
      dispatch({ type: "models", models });
      dispatch({ type: "workspace", workspace });
      dispatch({ type: "rubrics", rubrics });
      dispatch({ type: "sessions", sessions: page.sessions });
      setSessionPage({ total: page.total, nextOffset: page.nextOffset });
      dispatch({
        type: "approved",
        versionId: rubrics.find((rubric) => rubric.approved)?.versionId,
      });
    } catch (error) {
      dispatch({
        type: "error",
        error:
          error instanceof Error
            ? error.message
            : "The local services did not answer.",
      });
    } finally {
      dispatch({ type: "busy", busy: false });
    }
  }

  async function loadMoreSessions() {
    if (sessionPage.nextOffset === null) {
      return;
    }
    dispatch({ type: "busy", busy: true });
    try {
      const page = await api.listSessions({
        limit: 20,
        offset: sessionPage.nextOffset,
      });
      dispatch({
        type: "sessions",
        sessions: [...state.sessions, ...page.sessions],
      });
      setSessionPage({ total: page.total, nextOffset: page.nextOffset });
    } catch (error) {
      dispatch({
        type: "error",
        error:
          error instanceof Error
            ? error.message
            : "The saved interviews could not be loaded.",
      });
    } finally {
      dispatch({ type: "busy", busy: false });
    }
  }

  async function openSession(id: string) {
    dispatch({ type: "busy", busy: true });
    try {
      const session = await api.getSession(id);
      dispatch({ type: "viewSession", session: session ?? undefined });
    } catch (error) {
      dispatch({
        type: "error",
        error:
          error instanceof Error ? error.message : "That session could not be opened.",
      });
    } finally {
      dispatch({ type: "busy", busy: false });
    }
  }

  async function deleteSession(id: string) {
    dispatch({ type: "busy", busy: true });
    try {
      await api.deleteSession(id);
      dispatch({ type: "sessions", sessions: state.sessions.filter((entry) => entry.id !== id) });
      setSessionPage((current) => ({
        ...current,
        total: Math.max(0, current.total - 1),
      }));
    } catch (error) {
      dispatch({
        type: "error",
        error:
          error instanceof Error ? error.message : "That session could not be deleted.",
      });
    } finally {
      dispatch({ type: "busy", busy: false });
    }
  }

  return (
    <div className="screen">
      <header className="screen-head">
        <p className="eyebrow">{strings.app.oneLine}</p>
        <h1>Start an interview</h1>
      </header>

      {belowMinimum && tier && (
        <Notice tone="warn">
          This device is below the minimum for a local interview. {tier.reason}{" "}
          You can still build a rubric, but starting an interview is disabled.
        </Notice>
      )}

      <div className="chip-row">
        <Chip
          label={ollamaReady ? `Ollama: ${state.models.length} model${state.models.length === 1 ? "" : "s"}` : "Ollama not responding"}
          tone={ollamaReady ? "live" : "warn"}
          title="Local language models found on this device"
        />
        <Chip
          label={`Rubrics: ${approved.length} approved`}
          tone={approved.length > 0 ? "live" : "pending"}
          title="Approved rubrics in the local library"
        />
        <Chip label="Storage: not measured" tone="pending" title="Section 8 storage manager" />
        <Button onClick={() => void refresh()} variant="quiet">
          Refresh
        </Button>
      </div>

      <Panel title="Before you begin">
        {state.consent ? (
          <p className="muted">
            You have confirmed this is an AI interview on this device. Change that in
            Setup.
          </p>
        ) : (
          <>
            <p className="muted">
              {strings.consent.body} Confirm it here before the interview starts.
            </p>
            <label className="consent-row">
              <input
                type="checkbox"
                checked={state.consent}
                onChange={(event) =>
                  dispatch({ type: "consent", consent: event.target.checked })
                }
              />
              <span>{strings.consent.label}</span>
            </label>
          </>
        )}
      </Panel>

      <Panel title="How you will answer">
        <p className="muted">
          A text interview never opens the microphone. Choose it when this device
          has no microphone, or when Windows blocks microphone access for desktop
          apps.
        </p>
        <Field label="ANSWER MODE" htmlFor="interview-mode">
          <select
            id="interview-mode"
            value={state.interviewMode}
            disabled={sessionLive}
            aria-describedby={sessionLive ? "interview-mode-locked" : undefined}
            onChange={(event) =>
              dispatch({
                type: "interviewMode",
                mode: event.target.value === "text" ? "text" : "voice",
              })
            }
          >
            <option value="voice">Voice — speak your answers</option>
            <option value="text">Text — type your answers, no microphone</option>
          </select>
        </Field>
        {sessionLive ? (
          <p className="muted" id="interview-mode-locked">
            The answer mode is fixed while an interview is running. Finish or end
            this one to change how you answer.
          </p>
        ) : null}
      </Panel>

      <Panel title="Candidate brief (optional)">
        <p className="muted">
          Paste resume highlights, project names, or a short introduction. The
          interviewer uses this to personalize the introduction and project
          questions. It is context, not a score.
        </p>
        <Field label="RESUME HIGHLIGHTS OR PROJECTS" htmlFor="candidate-brief">
          <textarea
            id="candidate-brief"
            className="textarea"
            rows={4}
            maxLength={2000}
            value={candidateBrief}
            placeholder="Example: Payments migration at Acme; led the idempotency work; reduced duplicate charges from 1.2% to 0.03%."
            onChange={(event) => setCandidateBrief(event.target.value)}
          />
        </Field>
        <p className="field-hint">{candidateBrief.length} / 2000 characters</p>
      </Panel>

      <Panel title="Rubric library">
        {state.rubrics.length === 0 ? (
          <>
            <p className="muted">
              No rubrics yet. Build one from a job description so the interview
              asks about the role in front of you.
            </p>
            <Button
              variant="primary"
              onClick={() => dispatch({ type: "screen", screen: "intake" })}
            >
              Build a rubric
            </Button>
          </>
        ) : (
          <ul className="list">
            {state.rubrics.map((rubric) => (
              <li key={rubric.versionId} className="list-item">
                <div>
                  <span className="item-title">{rubric.name}</span>
                  <span className="item-detail">
                    {rubric.competencyCount} competencies
                    {rubric.seniorityBand ? ` · ${rubric.seniorityBand}` : ""}
                    {rubric.approved ? "" : " · draft, not approved"}
                  </span>
                </div>
                <div className="button-row">
                  <Button
                    variant={rubric.approved ? "primary" : "secondary"}
                    disabled={!rubric.approved || state.busy || belowMinimum}
                    onClick={() =>
                      onNewInterview(
                        rubric.approved ? rubric.versionId : undefined,
                        false,
                        candidateBrief.trim() || undefined,
                      )
                    }
                  >
                    {rubric.approved ? "Interview" : "Approve first"}
                  </Button>
                  {practiceEnabled && (
                    <Button
                      variant="secondary"
                      disabled={!rubric.approved || state.busy || belowMinimum}
                      onClick={() =>
                        onNewInterview(
                          rubric.approved ? rubric.versionId : undefined,
                          true,
                          candidateBrief.trim() || undefined,
                        )
                      }
                    >
                      Practice
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Recent sessions">
        {state.sessions.length === 0 ? (
          <p className="muted">
            No completed interviews yet. When one finishes, its report and
            transcript are saved here on this device.
          </p>
        ) : (
          <>
            <ul className="list">
              {state.sessions.map((session) => (
                <li key={session.id} className="list-item">
                  <div>
                    <span className="item-title">{session.role}</span>
                    <span className="item-detail">
                      {formatDateTime(session.endedAt)}
                      {session.overall !== undefined ? ` · overall ${session.overall}/5` : " · no report"}
                      {` · ${session.turnCount} answer${session.turnCount === 1 ? "" : "s"}`}
                    </span>
                  </div>
                  <span className="item-actions">
                    <Button
                      variant="secondary"
                      disabled={state.busy}
                      onClick={() => void openSession(session.id)}
                    >
                      Open
                    </Button>
                    <Button
                      variant="quiet"
                      disabled={state.busy}
                      onClick={() => void deleteSession(session.id)}
                    >
                      Delete
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
            {sessionPage.nextOffset !== null && (
              <div className="button-row">
                <Button
                  variant="secondary"
                  disabled={state.busy}
                  onClick={() => void loadMoreSessions()}
                >
                  Load more ({state.sessions.length} of {sessionPage.total})
                </Button>
              </div>
            )}
          </>
        )}
      </Panel>

      <Panel title="Interview brain">
        <Field
          label="Reasoning model"
          htmlFor="brain"
          hint="Local keeps the transcript on this device. A cloud brain sends the opening, answers and scores to that provider."
        >
          <select
            id="brain"
            value={state.selectedBrainProviderId ?? ""}
            onChange={(event) =>
              dispatch({
                type: "brain",
                providerId: event.target.value || undefined,
              })
            }
            disabled={state.busy}
          >
            <option value="">Local Ollama</option>
            {cloudBrains.map((provider) => (
              <option key={provider.id} value={provider.id}>
                {provider.label} · {provider.models.interviewer}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Local model"
          htmlFor="local-model"
          hint="Used for rubric extraction and as the fallback when a cloud turn fails."
        >
          <select
            id="local-model"
            value={state.selectedModel}
            onChange={(event) =>
              dispatch({ type: "model", model: event.target.value })
            }
            disabled={state.busy || state.models.length === 0}
          >
            {state.models.length === 0 && (
              <option value="">No local model detected</option>
            )}
            {state.models.map((model) => (
              <option key={model} value={model}>
                {model}
              </option>
            ))}
          </select>
        </Field>
        {selectedCloudBrain && (
          <Notice tone="warn">
            This interview sends the transcript to {selectedCloudBrain.label}.
            Keep the local model installed as the fallback; it is also used for
            rubric extraction.
          </Notice>
        )}
        {localOnly && providers.length > 0 && (
          <Notice>
            Cloud brains are stored but disabled because this workspace sets
            <code>localOnly</code> to <code>true</code>.
          </Notice>
        )}
      </Panel>

      <Panel title="This device">
        <dl className="definitions">
          <DefinitionRow
            term="Interviewer model"
            detail={brainLabel}
          />
          <DefinitionRow
            term="Profile"
            detail={
              state.workspace
                ? `${state.workspace.profiles.length} available${
                    state.workspace.overriddenProfileIds.length
                      ? `, ${state.workspace.overriddenProfileIds.length} customised`
                      : ""
                  }`
                : "unknown"
            }
          />
          <DefinitionRow
            term="Vocabulary"
            detail={`${state.workspace?.vocabulary.length ?? 0} terms for speech recognition`}
          />
        </dl>
        {state.workspace?.problems.map((problem) => (
          <Notice tone="warn" key={problem}>
            {problem}
          </Notice>
        ))}
      </Panel>
    </div>
  );
}