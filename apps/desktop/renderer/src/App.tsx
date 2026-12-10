import { useEffect, useMemo, useRef, useState } from "react";
import type { DesktopApi } from "../../../../packages/shared/src/desktopApi";
import { createBrowserTestApi } from "../browserTestApi";
import {
  persistAudioDeviceId,
  readStoredAudioDeviceId,
} from "../audioDevices";
import { strings } from "./ui/strings";
import { Notice } from "./ui/components";
import { preferencesKey } from "./ui/interviewMode";
import {
  StoreProvider,
} from "./ui/storeContext";
import { useStore } from "./ui/storeContext";
import type { Screen } from "./ui/store";
import { useVoiceSession } from "./ui/useVoiceSession";
import { HomeScreen } from "./screens/Home";
import { IntakeScreen } from "./screens/Intake";
import { InterviewScreen } from "./screens/Interview";
import { ReportScreen } from "./screens/Report";
import { SetupScreen } from "./screens/Setup";
import { SettingsScreen } from "./screens/Settings";
import { LegalDialog } from "./ui/LegalDialog";
import { ShortcutsDialog } from "./ui/ShortcutsDialog";
import { DeveloperDuplexPreview } from "./ui/DeveloperDuplexPreview";
import { resolveShortcut } from "./ui/shortcuts";

const consentKey = "open-interview.consent";

const screensWithInlineError = new Set<Screen>(["intake", "interview", "setup"]);

const navigation: Array<{ screen: Screen; label: string }> = [
  { screen: "home", label: strings.nav.home },
  { screen: "intake", label: strings.nav.intake },
  { screen: "interview", label: strings.nav.interview },
  { screen: "report", label: strings.nav.report },
  { screen: "settings", label: strings.nav.settings },
  { screen: "setup", label: strings.nav.setup },
];

function Shell({ api, isBrowserTest }: { api: DesktopApi; isBrowserTest: boolean }) {
  const { state, dispatch } = useStore();
  const session = useVoiceSession(api);
  const { resumeLiveSession, toggleMute, repeatQuestion } = session;
  const resumedRef = useRef(false);
  const [legalOpen, setLegalOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.textSize = state.textSize;
  }, [state.textSize]);

  useEffect(() => {
    if (state.theme === "system") {
      delete document.documentElement.dataset.theme;
    } else {
      document.documentElement.dataset.theme = state.theme;
    }
  }, [state.theme]);

  // Consent is a decision the candidate already made, so it survives a restart
  // instead of silently needing the same tick again on every launch.
  useEffect(() => {
    try {
      if (window.localStorage.getItem(consentKey) === "yes") {
        dispatch({ type: "consent", consent: true });
      }
    } catch {
      // A renderer without storage still works; consent is asked again.
    }
  }, [dispatch]);

  useEffect(() => {
    try {
      if (state.consent) {
        window.localStorage.setItem(consentKey, "yes");
      } else {
        window.localStorage.removeItem(consentKey);
      }
    } catch {
      // Nothing to persist to; the checkbox still reflects this session.
    }
  }, [state.consent]);

  // The microphone choice survives a restart, like the consent decision.
  useEffect(() => {
    try {
      const stored = readStoredAudioDeviceId(window.localStorage);
      if (stored) {
        dispatch({ type: "audioDevice", deviceId: stored });
      }
    } catch {
      // A renderer without storage still uses the system default.
    }
  }, [dispatch]);

  useEffect(() => {
    try {
      persistAudioDeviceId(window.localStorage, state.audioDeviceId);
    } catch {
      // Nothing to persist to; the choice still applies to this session.
    }
  }, [state.audioDeviceId]);

  // Captions, timer, speaker choice and the answer mode are preferences, not
  // interview state. `interviewMode` is deliberately not restored here:
  // `StoreProvider` reads it synchronously during its first render, because the
  // resume effect in that same commit decides whether to open the microphone,
  // and an effect-based restore would run after it and record a reloaded text
  // interview.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(preferencesKey);
      if (!raw) return;
      const stored = JSON.parse(raw) as {
        captions?: unknown;
        showTimer?: unknown;
        outputDeviceId?: unknown;
        clearTranscriptOnComplete?: unknown;
        theme?: unknown;
      };
      if (typeof stored.captions === "boolean") {
        dispatch({ type: "captions", captions: stored.captions });
      }
      if (typeof stored.showTimer === "boolean") {
        dispatch({ type: "showTimer", showTimer: stored.showTimer });
      }
      if (typeof stored.outputDeviceId === "string") {
        dispatch({ type: "outputDevice", deviceId: stored.outputDeviceId });
      }
      if (typeof stored.clearTranscriptOnComplete === "boolean") {
        dispatch({
          type: "clearTranscriptOnComplete",
          clear: stored.clearTranscriptOnComplete,
        });
      }
      if (
        stored.theme === "system" ||
        stored.theme === "light" ||
        stored.theme === "dark"
      ) {
        dispatch({ type: "theme", theme: stored.theme });
      }
    } catch {
      // A renderer without storage keeps the defaults.
    }
  }, [dispatch]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        preferencesKey,
        JSON.stringify({
          captions: state.captions,
          showTimer: state.showTimer,
          outputDeviceId: state.outputDeviceId,
          clearTranscriptOnComplete: state.clearTranscriptOnComplete,
          theme: state.theme,
          interviewMode: state.interviewMode,
        }),
      );
    } catch {
      // Nothing to persist to; the choice still applies to this session.
    }
  }, [
    state.captions,
    state.showTimer,
    state.outputDeviceId,
    state.clearTranscriptOnComplete,
    state.theme,
    state.interviewMode,
  ]);

  // A network change does not stop local services, but it does mean an
  // external provider would fail. Surface it instead of waiting for a timeout.
  useEffect(() => {
    const update = () => dispatch({ type: "online", online: navigator.onLine });
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, [dispatch]);

  // Keyboard shortcuts are a convenience, not the only path: every action they
  // trigger is also a named button. They are ignored while a modal is open or
  // while the candidate is typing.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (legalOpen || shortcutsOpen) return;
      const action = resolveShortcut(event, event.target);
      if (!action) return;
      if (action === "help") {
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      const live =
        state.screen === "interview" &&
        state.startedAtMs !== undefined &&
        state.finishedAtMs === undefined;
      if (!live) return;
      event.preventDefault();
      if (action === "toggle-mute") toggleMute();
      if (action === "repeat-question") repeatQuestion();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    legalOpen,
    repeatQuestion,
    shortcutsOpen,
    state.finishedAtMs,
    state.screen,
    state.startedAtMs,
    toggleMute,
  ]);

  function navigate(screen: Screen) {    if (
      state.screen === "interview" &&
      screen !== "interview" &&
      state.startedAtMs !== undefined &&
      state.finishedAtMs === undefined
    ) {
      const leave = window.confirm(
        "Leave the interview? It stays resumable from the Interview screen.",
      );
      if (!leave) return;
    }
    dispatch({ type: "screen", screen });
  }

  // A renderer crash or reload loses React state but not the main-process
  // session. Restore the transcript and reopen the microphone once per mount.
  useEffect(() => {
    if (resumedRef.current) {
      return;
    }
    resumedRef.current = true;
    void (async () => {
      try {
        const live = await api.getLiveSession();
        if (!live.active) {
          return;
        }
        dispatch({
          type: "transcript",
          transcript: live.transcript.map((line, index) => ({
            id: `recovered-${index}`,
            role: line.role,
            text: line.text,
          })),
        });
        dispatch({ type: "screen", screen: "interview" });
        await resumeLiveSession(live);
      } catch (error) {
        dispatch({
          type: "error",
          error:
            error instanceof Error
              ? error.message
              : "The live interview could not be recovered.",
        });
      }
    })();
  }, [api, dispatch, resumeLiveSession]);

  // A deep link is only delivered after the main process validated it and the
  // user confirmed. Opening it still re-reads the record, so a deleted session
  // cannot leave a stale report on screen.
  useEffect(() => {
    return api.onOpenSession((sessionId) => {
      void (async () => {
        try {
          const stored = await api.getSession(sessionId);
          if (!stored) {
            dispatch({
              type: "error",
              error: "That saved interview was not found.",
            });
            return;
          }
          dispatch({ type: "viewSession", session: stored });
        } catch (error) {
          dispatch({
            type: "error",
            error:
              error instanceof Error
                ? error.message
                : "That saved interview could not be opened.",
          });
        }
      })();
    });
  }, [api, dispatch]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [models, workspace, rubrics, sessionPage] = await Promise.all([
          api.listModels(),
          api.getWorkspace(),
          api.listRubrics(),
          api.listSessions({ limit: 20 }),
        ]);
        if (cancelled) {
          return;
        }
        dispatch({ type: "models", models });
        dispatch({ type: "workspace", workspace });
        dispatch({ type: "rubrics", rubrics });
        dispatch({ type: "sessions", sessions: sessionPage.sessions });
        dispatch({
          type: "approved",
          versionId: rubrics.find((rubric) => rubric.approved)?.versionId,
        });
      } catch (error) {
        if (!cancelled) {
          dispatch({
            type: "error",
            error:
              error instanceof Error
                ? error.message
                : "The local services did not answer.",
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, dispatch]);

  async function openRubric(versionId: string) {
    try {
      const rubric = await api.getRubric(versionId);
      if (rubric) {
        dispatch({ type: "rubric", rubric });
      }
    } catch {
      dispatch({ type: "rubric", rubric: undefined });
    }
  }

  function startInterview(
    versionId?: string,
    practice = false,
    candidateBrief?: string,
  ) {
    if (versionId) {
      void openRubric(versionId).then(() =>
        session.startSession(versionId, practice, candidateBrief),
      );
      return;
    }
    void session.startSession(
      state.approvedRubricId,
      practice,
      candidateBrief,
    );
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <header className="topbar">
        <span className="wordmark" aria-label={strings.app.name}>
          <span className="wordmark-mark" aria-hidden="true">
            ◉
          </span>
          <span>OPEN INTERVIEW</span>
        </span>
        <nav className="nav" aria-label="Main">
          {navigation.map((entry) => (
            <button
              key={entry.screen}
              type="button"
              className={entry.screen === state.screen ? "nav-item is-active" : "nav-item"}
              aria-current={entry.screen === state.screen ? "page" : undefined}
              onClick={() => navigate(entry.screen)}
            >
              {entry.label}
            </button>
          ))}
        </nav>
        <span className="privacy-label">
          <span className="privacy-dot" aria-hidden="true" />
          {isBrowserTest
            ? "BROWSER TEST"
            : state.selectedBrainProviderId
              ? "CLOUD BRAIN"
              : "LOCAL SESSION"}
        </span>
      </header>

      <main className="content" id="main-content" tabIndex={-1}>
        {!state.online && (
          <Notice tone="warn">
            This device is offline. Local services still work; external
            providers are unavailable.
          </Notice>
        )}
        {state.screen === "home" && (
          <>
            <HomeScreen api={api} onNewInterview={startInterview} />
            <DeveloperDuplexPreview api={api} rubricVersionId={state.approvedRubricId} />
          </>
        )}
        {state.screen === "intake" && <IntakeScreen api={api} />}
        {state.screen === "interview" && (
          <InterviewScreen api={api} session={session} />
        )}
        {state.screen === "report" && <ReportScreen api={api} />}
        {state.screen === "settings" && (
          <SettingsScreen api={api} onOpenLegal={() => setLegalOpen(true)} />
        )}
        {state.screen === "setup" && (
          <SetupScreen api={api} onOpenLegal={() => setLegalOpen(true)} />
        )}

        {/* Screens that render the error next to the control that failed own it, so
            the banner is not repeated twice on the same screen. */}
        {state.error && !screensWithInlineError.has(state.screen) && (
          <Notice tone="error">{state.error}</Notice>
        )}
      </main>

      <footer className="footer">
        <span>NO RECORDING RETAINED</span>
        <span className="footer-divider" aria-hidden="true" />
        <span>LOCAL MODELS ONLY</span>
        <span className="footer-divider" aria-hidden="true" />
        <button
          className="footer-link"
          type="button"
          onClick={() => setLegalOpen(true)}
        >
          Privacy and terms
        </button>
        <span className="footer-divider" aria-hidden="true" />
        <button
          className="footer-link"
          type="button"
          onClick={() => setShortcutsOpen(true)}
        >
          Keyboard shortcuts
        </button>
      </footer>

      <LegalDialog open={legalOpen} onClose={() => setLegalOpen(false)} />
      <ShortcutsDialog
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />
    </div>
  );
}

function resolveApi(): DesktopApi {
  if (window.openChakra) {
    return window.openChakra;
  }
  if (import.meta.env.DEV) {
    return createBrowserTestApi();
  }
  throw new Error("The Electron voice interface is unavailable.");
}

export function App() {
  // Resolve the bridge once. Re-reading `window.openChakra` on every render
  // gives effects a new dependency identity and restarts the startup calls.
  const api = useMemo(resolveApi, []);
  return (
    <StoreProvider>
      <Shell api={api} isBrowserTest={!window.openChakra} />
    </StoreProvider>
  );
}