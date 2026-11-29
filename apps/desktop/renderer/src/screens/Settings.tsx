import { useEffect, useState } from "react";
import type {
  DesktopApi,
  MicrophoneAccess,
  ProviderProfileView,
  ProviderTestResult,
} from "../../../../../packages/shared/src/desktopApi";
import {
  listAudioInputs,
  watchAudioInputs,
  type AudioInput,
} from "../../audioDevices";
import { microphoneAccessGuidance } from "../../microphoneAccess";
import { bluetoothGuidance, hasBluetoothInput } from "../bluetooth";
import { MicTest } from "../ui/MicTestPanel";
import { currentTimeZone } from "../ui/format";
import { Button, DefinitionRow, Field, Notice, Panel, Placeholder } from "../ui/components";
import { useStore } from "../ui/storeContext";

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

export function SettingsScreen({
  api,
  onOpenLegal,
}: {
  api: DesktopApi;
  onOpenLegal?: () => void;
}) {
  const { state, dispatch } = useStore();
  const [usage, setUsage] = useState<Array<{ label: string; bytes: number }> | undefined>();
  const [totalBytes, setTotalBytes] = useState(0);
  const [note, setNote] = useState<string | undefined>();
  const [providerList, setProviderList] = useState<ProviderProfileView[] | undefined>();
  const [providerTests, setProviderTests] = useState<Record<string, string>>({});
  const [keychainReady, setKeychainReady] = useState(true);
  const [providerNote, setProviderNote] = useState<string | undefined>();
  const [audioInputs, setAudioInputs] = useState<AudioInput[] | undefined>();
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[] | undefined>();
  const [audioNote, setAudioNote] = useState<string | undefined>();
  const [micAccess, setMicAccess] = useState<MicrophoneAccess>("unknown");
  const [diagnosticsNote, setDiagnosticsNote] = useState<string | undefined>();
  const [memory, setMemory] = useState<Awaited<ReturnType<DesktopApi["getMemoryUsage"]>> | undefined>();
  const [power, setPower] = useState<{ onBattery: boolean } | undefined>();
  const [versionContract, setVersionContract] = useState<
    Awaited<ReturnType<DesktopApi["getVersionContract"]>> | undefined
  >();

  useEffect(() => {
    let cancelled = false;
    void api
      .getMicrophoneAccess()
      .then((access) => {
        if (!cancelled) setMicAccess(access);
      })
      .catch(() => {
        if (!cancelled) setMicAccess("unknown");
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  useEffect(() => {
    let cancelled = false;
    async function refresh() {
      try {
        const inputs = await listAudioInputs();
        if (!cancelled) {
          setAudioInputs(inputs);
          setAudioNote(undefined);
        }
      } catch (error) {
        if (!cancelled) {
          setAudioInputs([]);
          setAudioNote(
            error instanceof Error
              ? error.message
              : "Microphones could not be listed.",
          );
        }
      }
    }

    void refresh();
    let unwatch: (() => void) | undefined;
    try {
      unwatch = watchAudioInputs(() => void refresh());
    } catch {
      // A renderer without mediaDevices still shows the system default.
    }
    return () => {
      cancelled = true;
      unwatch?.();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (!cancelled) {
          setAudioOutputs(
            devices.filter((device) => device.kind === "audiooutput"),
          );
        }
      } catch {
        if (!cancelled) setAudioOutputs([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [list, available] = await Promise.all([
          api.listProviders(),
          api.keychainAvailable(),
        ]);
        if (!cancelled) {
          setProviderList(list);
          setKeychainReady(available);
        }
      } catch {
        // The panel still renders; an unreadable list reads as none configured.
        if (!cancelled) {
          setProviderList([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  async function removeProvider(id: string) {
    try {
      await api.removeProvider(id);
      setProviderList(await api.listProviders());
      setProviderTests((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
      setProviderNote("Provider removed.");
    } catch (error) {
      setProviderNote(
        error instanceof Error ? error.message : "That provider could not be removed.",
      );
    }
  }

  async function testProvider(id: string, label: string) {
    setProviderTests((current) => ({ ...current, [id]: `Testing ${label}…` }));
    try {
      const result = await api.testProvider(id);
      setProviderTests((current) => ({
        ...current,
        [id]:
          result.authenticated === false
            ? result.message
            : result.reachable
              ? result.message
              : `Not reachable. ${result.message}`,
      }));
    } catch (error) {
      setProviderTests((current) => ({
        ...current,
        [id]:
          error instanceof Error
            ? error.message
            : "That provider could not be reached.",
      }));
    }
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await api.getStorageUsage();
        if (cancelled) {
          return;
        }
        setUsage(result.entries);
        setTotalBytes(result.totalBytes);
      } catch {
        // The panel still renders; a missing total reads as nothing stored.
        if (!cancelled) {
          setUsage([]);
          setTotalBytes(0);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  useEffect(() => {
    let cancelled = false;
    void api
      .getMemoryUsage()
      .then((value) => {
        if (!cancelled) setMemory(value);
      })
      .catch(() => {
        if (!cancelled) setMemory(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  useEffect(() => {
    let cancelled = false;
    void api
      .getPowerStatus()
      .then((value) => {
        if (!cancelled) setPower(value);
      })
      .catch(() => {
        if (!cancelled) setPower(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  useEffect(() => {
    let cancelled = false;
    void api
      .getVersionContract()
      .then((value) => {
        if (!cancelled) setVersionContract(value);
      })
      .catch(() => {
        if (!cancelled) setVersionContract(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  async function copyDiagnostics() {
    try {
      const text = await api.getDiagnostics();
      await navigator.clipboard.writeText(text);
      setDiagnosticsNote("Diagnostics copied to the clipboard.");
    } catch {
      setDiagnosticsNote("Diagnostics could not be copied.");
    }
  }

  async function purge() {
    try {
      const deleted = await api.purgeAll();
      if (deleted) {
        setUsage([]);
        setTotalBytes(0);
        setNote("Everything saved on this device has been deleted.");
      } else {
        setNote("Purge cancelled.");
      }
    } catch (error) {
      setNote(
        error instanceof Error ? error.message : "The stored data could not be deleted.",
      );
    }
  }

  return (
    <div className="screen">
      <header className="screen-head">
        <p className="eyebrow">Settings</p>
        <h1>This device</h1>
      </header>

      <Panel title="Accessibility">
        <Field
          label="APPEARANCE"
          htmlFor="theme"
          hint="Light matches the original white interface. System follows Windows."
        >
          <select
            id="theme"
            value={state.theme}
            onChange={(event) =>
              dispatch({
                type: "theme",
                theme: event.target.value as typeof state.theme,
              })
            }
          >
            <option value="light">Light</option>
            <option value="dark">Dark</option>
            <option value="system">System</option>
          </select>
        </Field>
        <Field
          label="TEXT SIZE"
          htmlFor="text-size"
          hint="Scales the interface without zooming the window."
        >
          <select
            id="text-size"
            value={state.textSize}
            onChange={(event) =>
              dispatch({
                type: "textSize",
                textSize: event.target.value as typeof state.textSize,
              })
            }
          >
            <option value="default">Default</option>
            <option value="large">Large</option>
            <option value="xlarge">Extra large</option>
          </select>
        </Field>
        <Field
          label="MOTION"
          htmlFor="motion-tier"
          hint="The presence animation is the only moving element. Reduced-motion settings in the system always win."
        >
          <select
            id="motion-tier"
            value={state.motion}
            onChange={(event) =>
              dispatch({ type: "motion", motion: event.target.value as typeof state.motion })
            }
          >
            <option value="auto">Auto (needs the meter)</option>
            <option value="full">Full</option>
            <option value="light">Light</option>
            <option value="off">Off</option>
          </select>
        </Field>
        <p className="muted">
          Captions are always on and are the fallback when speech output fails.
        </p>
        <label className="consent-row">
          <input
            type="checkbox"
            checked={state.captions}
            onChange={(event) =>
              dispatch({ type: "captions", captions: event.target.checked })
            }
          />
          <span>Show live captions during the interview</span>
        </label>
        <label className="consent-row">
          <input
            type="checkbox"
            checked={state.showTimer}
            onChange={(event) =>
              dispatch({ type: "showTimer", showTimer: event.target.checked })
            }
          />
          <span>Show the timer and round progress</span>
        </label>
        <Field
          label="IDLE CHECK"
          htmlFor="idle-timeout"
          hint="If there is no answer for this long, the interview asks whether you are still there. It does not end the session by itself."
        >
          <select
            id="idle-timeout"
            value={state.idleTimeoutMinutes}
            onChange={(event) =>
              dispatch({
                type: "idleTimeout",
                minutes: Number(event.target.value),
              })
            }
          >
            <option value={5}>5 minutes</option>
            <option value={10}>10 minutes</option>
            <option value={20}>20 minutes</option>
            <option value={0}>Off</option>
          </select>
        </Field>
      </Panel>

      <Panel title="Microphone">
        <Field
          label="INPUT"
          htmlFor="audio-device"
          hint="Used for the next interview. If it disconnects, the app falls back to the system default."
        >
          <select
            id="audio-device"
            value={state.audioDeviceId ?? ""}
            onChange={(event) =>
              dispatch({
                type: "audioDevice",
                deviceId: event.target.value || undefined,
              })
            }
          >
            <option value="">System default</option>
            {state.audioDeviceId &&
              !audioInputs?.some(
                (input) => input.deviceId === state.audioDeviceId,
              ) && (
                <option value={state.audioDeviceId}>
                  Selected microphone (not connected)
                </option>
              )}
            {audioInputs?.map((input) => (
              <option key={input.deviceId} value={input.deviceId}>
                {input.label}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="OUTPUT"
          htmlFor="audio-output"
          hint="Used for the interviewer's spoken replies. Headphones are recommended; speaker echo can be transcribed as candidate speech."
        >
          <select
            id="audio-output"
            value={state.outputDeviceId ?? ""}
            onChange={(event) =>
              dispatch({
                type: "outputDevice",
                deviceId: event.target.value || undefined,
              })
            }
          >
            <option value="">System default</option>
            {state.outputDeviceId &&
              !audioOutputs?.some(
                (output) => output.deviceId === state.outputDeviceId,
              ) && (
                <option value={state.outputDeviceId}>
                  Selected speaker (not connected)
                </option>
              )}
            {audioOutputs?.map((output) => (
              <option key={output.deviceId} value={output.deviceId}>
                {output.label || "Speaker"}
              </option>
            ))}
          </select>
        </Field>
        <p className="muted">
          Headphones are recommended. When the candidate uses speakers, the
          interviewer's own voice can be picked up and transcribed as an answer;
          the app cannot reliably cancel that echo for every device.
        </p>
        <dl className="definitions">
          <DefinitionRow
            term="System permission"
            detail={
              micAccess === "granted"
                ? "Allowed"
                : micAccess === "denied" || micAccess === "restricted"
                  ? "Blocked"
                  : micAccess === "not-determined"
                    ? "Not decided yet"
                    : "Not reported on this Windows version"
            }
          />
        </dl>
        {microphoneAccessGuidance(micAccess) && (
          <Notice tone="warn">{microphoneAccessGuidance(micAccess)}</Notice>
        )}
        <p className="muted">
          Device names appear after microphone access is granted. Plugging or
          unplugging a headset updates this list.
        </p>
        <MicTest
          deviceId={state.audioDeviceId}
          outputDeviceId={state.outputDeviceId}
        />
        {hasBluetoothInput(audioInputs) && (
          <Notice tone="warn">{bluetoothGuidance}</Notice>
        )}
        {audioNote && <Notice tone="warn">{audioNote}</Notice>}
      </Panel>

      <Panel title="Process memory">
        {memory ? (
          <>
            <p className="muted">
              {formatBytes(memory.totalBytes)} across {memory.processes.length}{" "}
              processes. The app warns when the working set grows by 200 MB and
              25% over the startup baseline.
            </p>
            <dl className="definitions">
              {memory.processes.map((process) => (
                <DefinitionRow
                  key={process.pid}
                  term={`${process.type} · ${process.pid}`}
                  detail={`${formatBytes(process.workingSetBytes)} current · ${formatBytes(
                    process.peakWorkingSetBytes,
                  )} peak`}
                />
              ))}
              <DefinitionRow
                term="Power"
                detail={
                  power
                    ? power.onBattery
                      ? "on battery"
                      : "plugged in"
                    : "not reported"
                }
              />
              <DefinitionRow
                term="Version contract"
                detail={
                  versionContract
                    ? `app ${versionContract.appVersion} · protocol ${versionContract.protocolVersion} · data schema ${versionContract.dataSchemaVersion}`
                    : "not reported"
                }
              />
              <DefinitionRow term="Time zone" detail={currentTimeZone()} />
            </dl>
            {power?.onBattery && (
              <Notice tone="warn">
                This device is on battery. A long interview with local models
                will drain it faster and may be thermally throttled; plug in if
                you can.
              </Notice>
            )}
          </>
        ) : (
          <p className="muted">Process memory is not available.</p>
        )}
      </Panel>

      <Panel title="Workspace">
        <dl className="definitions">
          <DefinitionRow term="Company" detail={state.workspace?.company ?? "none set"} />
          <DefinitionRow
            term="Profiles"
            detail={`${state.workspace?.profiles.length ?? 0} available`}
          />
          <DefinitionRow
            term="Custom profiles"
            detail={
              state.workspace?.customProfileIds.length
                ? state.workspace.customProfileIds.join(", ")
                : "none"
            }
          />
          <DefinitionRow
            term="Vocabulary"
            detail={
              state.workspace?.vocabulary.length
                ? state.workspace.vocabulary.join(", ")
                : "none, speech recognition uses its own defaults"
            }
          />
          <DefinitionRow
            term="Default duration"
            detail={`${state.workspace?.defaultDurationMinutes ?? 30} minutes`}
          />
          <DefinitionRow
            term="Local only"
            detail={
              state.workspace?.localOnly === false
                ? "not enforced; external providers may be selected"
                : "enforced; external providers are never selected"
            }
          />
          <DefinitionRow
            term="Feature flags"
            detail={
              state.workspace?.features
                ? Object.entries(state.workspace.features)
                    .map(([flag, enabled]) => `${flag}: ${enabled ? "on" : "off"}`)
                    .join(" · ")
                : "not loaded"
            }
          />
        </dl>
        {state.workspace?.problems.map((problem) => (
          <Notice tone="warn" key={problem}>
            {problem}
          </Notice>
        ))}
        <Placeholder
          title="Editing the workspace from inside the app"
          why="The workspace is a JSON file in the app's data directory and is read at startup. Writing it back needs a file picker and a validated editor."
          blueprint="section 25.3"
        />
      </Panel>

      <Panel title="Local services">
        <dl className="definitions">
          <DefinitionRow term="Speech recognition" detail="whisper.cpp on 127.0.0.1:8178" />
          <DefinitionRow term="Language model" detail="Ollama on 127.0.0.1:11434" />
          <DefinitionRow term="Speech output" detail="Piper on 127.0.0.1:5000" />
          <DefinitionRow term="Override" detail="OPEN_CHAKRA_WHISPER_URL, _OLLAMA_URL, _PIPER_URL" />
        </dl>
        <p className="muted">
          Non-loopback URLs are rejected, so interview audio and text cannot be
          sent off this device by configuration.
        </p>
      </Panel>

      <Panel title="Storage and privacy">
        <dl className="definitions">
          {usage?.map((entry) => (
            <DefinitionRow key={entry.label} term={entry.label} detail={formatBytes(entry.bytes)} />
          ))}
          <DefinitionRow term="Total stored" detail={formatBytes(totalBytes)} />
          <DefinitionRow term="Audio" detail="Not retained — recording is off by default" />
        </dl>
        <p className="muted">
          Saved interviews and rubrics stay in the app's data directory on this
          device. Deleting them cannot be undone.
        </p>
        <label className="consent-row">
          <input
            type="checkbox"
            checked={state.clearTranscriptOnComplete}
            onChange={(event) =>
              dispatch({
                type: "clearTranscriptOnComplete",
                clear: event.target.checked,
              })
            }
          />
          <span>
            Delete the saved transcript and answers when the interview ends.
            The report and its evidence quotes are kept.
          </span>
        </label>
        {note && <p className="muted">{note}</p>}
        <div className="button-row">
          <Button variant="secondary" onClick={() => void purge()}>
            Delete all saved data
          </Button>
          {onOpenLegal && (
            <Button onClick={onOpenLegal}>Privacy notice and terms</Button>
          )}
        </div>
      </Panel>

      <Panel title="Support">
        <p className="muted">
          Copies the app, Electron, Chromium, Node, and OS versions. It never
          includes transcripts, rubrics, provider keys, or file paths.
        </p>
        <Button variant="secondary" onClick={() => void copyDiagnostics()}>
          Copy diagnostics
        </Button>
        {diagnosticsNote && <p className="muted">{diagnosticsNote}</p>}
      </Panel>

      <Panel title="Providers and fallbacks">
        {!keychainReady && (
          <Notice tone="warn">
            This device has no OS keychain available, so a cloud key cannot be
            stored safely. A local backend still works, and nothing leaves the
            device.
          </Notice>
        )}
        {providerList && providerList.length > 0 && state.workspace?.localOnly !== false && (
          <Notice tone="warn">
            These providers are stored but not selected because this workspace
            is local-only. Set <code>localOnly</code> to <code>false</code> in{" "}
            <code>workspace.json</code> and restart to allow them. Local Ollama,
            Whisper and Piper remain the fallback.
          </Notice>
        )}
        {providerList && providerList.length > 0 && state.workspace?.localOnly === false && (
          <Notice>
            Select a wired LLM provider as the interview brain on Home. Gnani
            uses Prisma for speech to text and Timbre for text to speech;
            OpenCode and other OpenAI-compatible providers can run the opening,
            replies and scoring. A local brain keeps reasoning on this device; a
            cloud brain sends the transcript to that provider. Local Ollama,
            Whisper and Piper remain the fallback.
          </Notice>
        )}
        {providerList && providerList.length > 0 ? (
          <ul className="list">
            {providerList.map((provider) => (
              <li key={provider.id} className="list-item">
                <div>
                  <span className="item-title">{provider.label}</span>
                  <span className="item-detail">{providerDetail(provider)}</span>
                  {providerTests[provider.id] && (
                    <span
                      className="item-detail provider-test-result"
                      role="status"
                    >
                      {providerTests[provider.id]}
                    </span>
                  )}
                </div>
                <span className="item-actions">
                  <Button
                    variant="quiet"
                    onClick={() => void testProvider(provider.id, provider.label)}
                  >
                    Test
                  </Button>
                  <Button variant="quiet" onClick={() => void removeProvider(provider.id)}>
                    Remove
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">
            No cloud provider is configured. The interview runs entirely on the
            local Ollama, Whisper and Piper services, so nothing leaves this
            device.
          </p>
        )}
        <p className="muted">
          A key is stored in the operating system's keychain and is never shown
          or sent back to this screen. A provider that sends data off this device
          is labelled as such.
        </p>
        <AddProviderForm
          api={api}
          keychainReady={keychainReady}
          providers={providerList ?? []}
          onNote={setProviderNote}
          onProviders={setProviderList}
        />
        {providerNote && (
          <p className="muted provider-note-live" role="status">
            {providerNote}
          </p>
        )}
        <p className="muted">
          Provider chains are live for the wired families. The Home picker
          chooses the reasoning brain; per-role ranking controls are not
          implemented yet.
        </p>
        <Button onClick={() => dispatch({ type: "screen", screen: "setup" })}>
          Run setup again
        </Button>
      </Panel>
    </div>
  );
}

type ProviderProfileInput = Parameters<DesktopApi["saveProvider"]>[0]["profile"];

type AddableFamilyId =
  | "openai-compat"
  | "anthropic"
  | "gemini"
  | "azure-openai"
  | "bedrock"
  | "speech"
  | "sarvam";

type ProviderKind = "llm" | "speech";

type ProviderOption = {
  id: string;
  family: AddableFamilyId;
  label: string;
  description: string;
  defaultBaseUrl: string;
  defaultModel: string;
  kind: ProviderKind;
  /** True only for families the live interview can actually select. */
  wired: boolean;
  structuredOutput: ProviderProfileInput["capabilities"]["structuredOutput"];
  streaming: boolean;
  sttModel?: string;
  ttsModel?: string;
};

const providerOptions: ProviderOption[] = [
  {
    id: "openai",
    family: "openai-compat",
    label: "OpenAI / ChatGPT",
    description:
      "GPT models through the OpenAI chat-completions API. The key is sent as a Bearer token.",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    kind: "llm",
    wired: true,
    structuredOutput: "schema",
    streaming: true,
  },
  {
    id: "openrouter",
    family: "openai-compat",
    label: "OpenRouter",
    description:
      "One key for many hosted models. Use the provider's model id, for example openai/gpt-4o-mini.",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    kind: "llm",
    wired: true,
    structuredOutput: "schema",
    streaming: true,
  },
  {
    id: "opencode",
    family: "openai-compat",
    label: "OpenCode",
    description:
      "OpenCode's OpenAI-compatible gateway. Paste the model id from its catalog.",
    defaultBaseUrl: "https://opencode.ai/zen/v1",
    defaultModel: "",
    kind: "llm",
    wired: true,
    structuredOutput: "schema",
    streaming: true,
  },
  {
    id: "sarvam-chat",
    family: "openai-compat",
    label: "Sarvam chat",
    description:
      "Sarvam's OpenAI-compatible chat endpoint. The key is sent as api-subscription-key.",
    defaultBaseUrl: "https://api.sarvam.ai/v1",
    defaultModel: "sarvam-30b",
    kind: "llm",
    wired: true,
    structuredOutput: "schema",
    streaming: true,
  },
  {
    id: "custom-openai",
    family: "openai-compat",
    label: "Custom OpenAI-compatible",
    description:
      "Any HTTPS server that exposes POST /chat/completions. Use this for a self-hosted gateway.",
    defaultBaseUrl: "",
    defaultModel: "",
    kind: "llm",
    wired: true,
    structuredOutput: "schema",
    streaming: true,
  },
  {
    id: "gnani",
    family: "speech",
    label: "Gnani (Prisma + Timbre)",
    description:
      "Gnani Prisma speech recognition and Timbre speech output. Uses X-API-Key-ID; Nalini / en-IN are the defaults. Timbre is in beta.",
    defaultBaseUrl: "https://api.vachana.ai",
    defaultModel: "",
    kind: "speech",
    wired: true,
    structuredOutput: "none",
    streaming: false,
    sttModel: "prisma-v2.5",
    ttsModel: "timbre-v2.5",
  },
  {
    id: "sarvam-speech",
    family: "sarvam",
    label: "Sarvam speech (Saaras + Bulbul)",
    description:
      "Sarvam Saaras speech recognition and Bulbul speech output. The key is sent as api-subscription-key.",
    defaultBaseUrl: "https://api.sarvam.ai",
    defaultModel: "",
    kind: "speech",
    wired: true,
    structuredOutput: "none",
    streaming: false,
    sttModel: "saaras:v4",
    ttsModel: "bulbul:v3",
  },
  {
    id: "anthropic",
    family: "anthropic",
    label: "Anthropic (stored only)",
    description:
      "Saved for later; the live interview does not select this family yet.",
    defaultBaseUrl: "https://api.anthropic.com",
    defaultModel: "",
    kind: "llm",
    wired: false,
    structuredOutput: "none",
    streaming: true,
  },
  {
    id: "gemini",
    family: "gemini",
    label: "Google Gemini (stored only)",
    description:
      "Saved for later; the live interview does not select this family yet.",
    defaultBaseUrl: "https://generativelanguage.googleapis.com",
    defaultModel: "",
    kind: "llm",
    wired: false,
    structuredOutput: "schema",
    streaming: true,
  },
  {
    id: "azure-openai",
    family: "azure-openai",
    label: "Azure OpenAI (stored only)",
    description:
      "Saved for later; the live interview does not select this family yet. The model field is the deployment name.",
    defaultBaseUrl: "https://your-resource.openai.azure.com",
    defaultModel: "",
    kind: "llm",
    wired: false,
    structuredOutput: "schema",
    streaming: true,
  },
  {
    id: "bedrock",
    family: "bedrock",
    label: "Amazon Bedrock (stored only)",
    description:
      "Saved for later; the live interview does not select this family yet.",
    defaultBaseUrl: "https://bedrock-runtime.us-east-1.amazonaws.com",
    defaultModel: "",
    kind: "llm",
    wired: false,
    structuredOutput: "none",
    streaming: true,
  },
];

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";
}

function providerId(label: string, family: AddableFamilyId, providers: ProviderProfileView[]): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || family;
  const taken = new Set(providers.map((provider) => provider.id));
  if (!taken.has(base)) {
    return base;
  }
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${base}-${suffix}`.slice(0, 64);
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
  return `${base.slice(0, 57)}-${taken.size}`;
}

function providerDetail(provider: ProviderProfileView): string {
  const roles = [
    provider.capabilities.llm ? "LLM" : undefined,
    provider.capabilities.stt ? "STT" : undefined,
    provider.capabilities.tts ? "TTS" : undefined,
  ].filter(Boolean);
  const models = [
    provider.models.interviewer,
    provider.models.stt,
    provider.models.tts,
  ].filter((value): value is string => Boolean(value));
  return [
    roles.join(" + "),
    models.join(" / "),
    provider.baseUrl,
    provider.hasKey ? "key stored" : "no key",
    provider.dataLeavesDevice ? "leaves this device" : "local only",
  ]
    .filter(Boolean)
    .join(" · ");
}

function AddProviderForm({
  api,
  keychainReady,
  providers,
  onNote,
  onProviders,
}: {
  api: DesktopApi;
  keychainReady: boolean;
  providers: ProviderProfileView[];
  onNote: (note: string) => void;
  onProviders: (providers: ProviderProfileView[]) => void;
}) {
  const first = providerOptions[0]!;
  const [optionId, setOptionId] = useState(first.id);
  const [label, setLabel] = useState(first.label);
  const [baseUrl, setBaseUrl] = useState(first.defaultBaseUrl);
  const [model, setModel] = useState(first.defaultModel);
  const [key, setKey] = useState("");
  const [sttEnabled, setSttEnabled] = useState(true);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<ProviderTestResult | undefined>();
  const option = providerOptions.find((candidate) => candidate.id === optionId) ?? first;
  const isSpeech = option.kind === "speech";

  let parsed: URL | undefined;
  try {
    parsed = new URL(baseUrl.trim());
  } catch {
    parsed = undefined;
  }
  const loopback = parsed ? isLoopbackHost(parsed.hostname) : false;
  const sendsDataOffDevice = parsed ? !loopback : true;

  function draftProfile(): ProviderProfileInput | undefined {
    const trimmedLabel = label.trim() || option.label;
    const trimmedModel = model.trim();
    let url: URL;
    try {
      url = new URL(baseUrl.trim());
    } catch {
      return undefined;
    }
    const isLoopback = isLoopbackHost(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback)) {
      return undefined;
    }
    if (isSpeech && !sttEnabled && !ttsEnabled) {
      return undefined;
    }
    const capabilities: ProviderProfileInput["capabilities"] = isSpeech
      ? { stt: sttEnabled, tts: ttsEnabled, structuredOutput: "none", streaming: false }
      : {
          llm: true,
          structuredOutput: option.structuredOutput,
          streaming: option.streaming,
        };
    const models: ProviderProfileInput["models"] = isSpeech
      ? {
          ...(option.sttModel ? { stt: option.sttModel } : {}),
          ...(option.ttsModel ? { tts: option.ttsModel } : {}),
        }
      : trimmedModel
        ? { interviewer: trimmedModel, evaluator: trimmedModel }
        : {};
    return {
      id: providerId(trimmedLabel, option.family, providers),
      family: option.family,
      label: trimmedLabel,
      baseUrl: url.toString(),
      capabilities,
      models,
      dataLeavesDevice: !isLoopback,
    };
  }

  function applyProbe(result: ProviderTestResult): void {
    if (result.roles?.stt === false) {
      setSttEnabled(false);
    }
    if (result.roles?.tts === false) {
      setTtsEnabled(false);
    }
    if (!model.trim() && result.suggestedModel) {
      setModel(result.suggestedModel);
    }
  }

  async function checkKey(): Promise<ProviderTestResult | undefined> {
    const profile = draftProfile();
    if (!profile) {
      const invalid: ProviderTestResult = {
        reachable: false,
        latencyMs: 0,
        message: isSpeech
          ? "Choose at least one speech role and a valid HTTPS URL first."
          : "Enter a valid HTTPS URL first.",
      };
      setProbe(invalid);
      return invalid;
    }
    const trimmedKey = key.trim();
    setProbing(true);
    try {
      const result = await api.probeProvider({
        profile,
        ...(trimmedKey ? { key: trimmedKey } : {}),
      });
      setProbe(result);
      applyProbe(result);
      return result;
    } catch (error) {
      const failed: ProviderTestResult = {
        reachable: false,
        latencyMs: 0,
        message:
          error instanceof Error
            ? error.message
            : "The key check could not be completed.",
      };
      setProbe(failed);
      return failed;
    } finally {
      setProbing(false);
    }
  }

  function chooseOption(id: string) {
    const next = providerOptions.find((candidate) => candidate.id === id) ?? first;
    setOptionId(next.id);
    setLabel(next.label);
    setBaseUrl(next.defaultBaseUrl);
    setModel(next.defaultModel);
    setKey("");
    setSttEnabled(true);
    setTtsEnabled(true);
    setProbe(undefined);
    onNote("");
  }

  async function submit() {
    const trimmedLabel = label.trim();
    const trimmedBaseUrl = baseUrl.trim();
    const trimmedModel = model.trim();
    const trimmedKey = key.trim();

    if (!trimmedLabel) {
      onNote("Give the provider a name.");
      return;
    }

    let url: URL;
    try {
      url = new URL(trimmedBaseUrl);
    } catch {
      onNote("Base URL must be a valid HTTPS URL.");
      return;
    }

    const isLoopback = isLoopbackHost(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback)) {
      onNote("Base URL must use HTTPS. Plain HTTP is only allowed for a loopback local service.");
      return;
    }

    if (isSpeech && !sttEnabled && !ttsEnabled) {
      onNote("Select speech to text, text to speech, or both.");
      return;
    }

    if (!isSpeech && !trimmedModel) {
      onNote("Add the model id this provider should use.");
      return;
    }

    if (!isLoopback && !keychainReady) {
      onNote("This device has no OS keychain, so a cloud key cannot be stored.");
      return;
    }
    if (!isLoopback && !trimmedKey) {
      onNote("Add the provider's API key. It is stored in the OS keychain.");
      return;
    }
    if (trimmedKey && !keychainReady) {
      onNote("This device has no OS keychain, so a cloud key cannot be stored.");
      return;
    }
    if (trimmedKey && probe?.authenticated === false) {
      onNote("That key was rejected by the provider. Fix it before saving.");
      return;
    }

    const dataLeavesDevice = !isLoopback;
    const capabilities: ProviderProfileInput["capabilities"] = isSpeech
      ? { stt: sttEnabled, tts: ttsEnabled, structuredOutput: "none", streaming: false }
      : {
          llm: true,
          structuredOutput: option.structuredOutput,
          streaming: option.streaming,
        };
    const models: ProviderProfileInput["models"] = isSpeech
      ? {
          ...(option.sttModel ? { stt: option.sttModel } : {}),
          ...(option.ttsModel ? { tts: option.ttsModel } : {}),
        }
      : { interviewer: trimmedModel, evaluator: trimmedModel };

    const profile: ProviderProfileInput = {
      id: providerId(trimmedLabel, option.family, providers),
      family: option.family,
      label: trimmedLabel,
      baseUrl: url.toString(),
      capabilities,
      models,
      dataLeavesDevice,
    };

    if (
      probe?.roles &&
      ((sttEnabled && probe.roles.stt === false) ||
        (ttsEnabled && probe.roles.tts === false))
    ) {
      onNote(
        "That key does not have every selected speech scope. Review the capabilities, then add the provider again.",
      );
      return;
    }
    if (trimmedKey && probe?.authenticated !== true) {
      const checked = await checkKey();
      if (checked?.authenticated === false) {
        onNote("That key was rejected by the provider. Fix it before saving.");
        return;
      }
      if (
        checked?.roles &&
        ((sttEnabled && checked.roles.stt === false) ||
          (ttsEnabled && checked.roles.tts === false))
      ) {
        onNote(
          "That key does not have every selected speech scope. Review the capabilities, then add the provider again.",
        );
        return;
      }
    }

    setSaving(true);
    onNote("");
    try {
      const saved = await api.saveProvider({
        profile,
        ...(trimmedKey ? { key: trimmedKey } : {}),
      });
      onProviders(await api.listProviders());
      setKey("");
      setSttEnabled(true);
      setTtsEnabled(true);
      setProbe(undefined);
      setOptionId(first.id);
      setLabel(first.label);
      setBaseUrl(first.defaultBaseUrl);
      setModel(first.defaultModel);

      if (!option.wired) {
        onNote(
          `${saved.label} was saved. This family is stored only; the live interview will not select it yet.`,
        );
        return;
      }

      onNote(`${saved.label} was added. Testing the connection…`);
      const test: ProviderTestResult = await api
        .testProvider(saved.id)
        .catch((error: unknown) => ({
          reachable: false,
          latencyMs: 0,
          message: error instanceof Error ? error.message : "The test call failed.",
        }));
      const partial =
        isSpeech && sttEnabled !== ttsEnabled
          ? " Only one speech capability was selected; the other falls back to the local model."
          : "";
      const outcome = !test.reachable
        ? `Test call: ${test.message}`
        : test.authenticated === false
          ? `The key was rejected: ${test.message}`
          : test.message;
      onNote(`${saved.label} was added. ${outcome}${partial}`);
    } catch (error) {
      onNote(error instanceof Error ? error.message : "Could not add the provider.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="provider-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Field
        label="Provider family"
        htmlFor="provider-family"
        hint="OpenAI-compatible and Gnani/Sarvam speech profiles are wired into the live interview. The stored-only families remain visible for forward compatibility."
      >
        <select
          id="provider-family"
          value={option.id}
          onChange={(event) => chooseOption(event.target.value)}
        >
          {providerOptions.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.label}
            </option>
          ))}
        </select>
      </Field>
      <p className="provider-description">{option.description}</p>
      {!option.wired && (
        <Notice tone="warn">
          This family can be saved, but the live interview does not select it yet.
          OpenAI-compatible and speech profiles are the wired paths.
        </Notice>
      )}
      <Field label="Name" htmlFor="provider-label">
        <input
          className="input"
          id="provider-label"
          value={label}
          maxLength={120}
          required
          onChange={(event) => setLabel(event.target.value)}
          disabled={saving}
        />
      </Field>
      <Field
        label="Base URL"
        htmlFor="provider-base-url"
        hint={
          loopback
            ? "Loopback only; the interview stays on this device."
            : "HTTPS is required. The API key and provider payload are sent to this address."
        }
      >
        <input
          className="input"
          id="provider-base-url"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={baseUrl}
          placeholder={option.defaultBaseUrl || "https://api.example.com/v1"}
          maxLength={2048}
          required
          onChange={(event) => {
            setBaseUrl(event.target.value);
            setProbe(undefined);
          }}
          disabled={saving}
        />
      </Field>
      {isSpeech ? (
        <div className="field">
          <span className="field-label">Models</span>
          <dl className="definitions provider-models">
            <DefinitionRow
              term={`Speech to text (${option.family === "sarvam" ? "Saaras" : "Prisma"})`}
              detail={option.sttModel ?? "provider default"}
            />
            <DefinitionRow
              term={`Text to speech (${option.family === "sarvam" ? "Bulbul" : "Timbre"})`}
              detail={option.ttsModel ?? "provider default"}
            />
          </dl>
          <p className="field-hint">
            The speech adapter selects these documented models; the provider
            may update them later.{" "}
            {option.family === "sarvam"
              ? "Saaras and Bulbul are Sarvam's current speech models."
              : "Timbre is in beta."}
          </p>
        </div>
      ) : (
        <Field
          label="Model"
          htmlFor="provider-model"
          hint="Used for both the interviewer and the evaluator."
        >
          <input
            className="input"
            id="provider-model"
            list="provider-model-options"
            value={model}
            maxLength={200}
            placeholder={option.defaultModel || "model id"}
            required
            onChange={(event) => setModel(event.target.value)}
            disabled={saving}
          />
          {probe?.models && probe.models.length > 0 && (
            <datalist id="provider-model-options">
              {probe.models.map((modelId) => (
                <option key={modelId} value={modelId} />
              ))}
            </datalist>
          )}
        </Field>
      )}
      <Field
        label="API key"
        htmlFor="provider-key"
        hint={
          !keychainReady
            ? "This device has no OS keychain, so a cloud key cannot be stored."
            : loopback
              ? "Optional for a loopback local service."
              : "Required for a cloud provider. The key is checked before saving, stored in the OS keychain, and never shown again."
        }
      >
        <input
          className="input"
          id="provider-key"
          type="password"
          value={key}
          autoComplete="off"
          maxLength={8192}
          onChange={(event) => {
            setKey(event.target.value);
            setProbe(undefined);
          }}
          onBlur={() => {
            if (key.trim()) void checkKey();
          }}
          disabled={!keychainReady || saving}
          required={!loopback}
        />
      </Field>
      {isSpeech ? (
        <fieldset className="field provider-capabilities">
          <legend className="field-label">Capabilities</legend>
          <label className="checkbox-row" htmlFor="provider-stt">
            <input
              id="provider-stt"
              type="checkbox"
              checked={sttEnabled}
              onChange={(event) => setSttEnabled(event.target.checked)}
              disabled={saving}
            />
            <span>
              <strong>
                Speech to text
                {option.family === "sarvam" ? " (Saaras)" : " (Prisma)"}
              </strong>
              <small>Candidate answers are transcribed by the provider.</small>
            </span>
          </label>
          <label className="checkbox-row" htmlFor="provider-tts">
            <input
              id="provider-tts"
              type="checkbox"
              checked={ttsEnabled}
              onChange={(event) => setTtsEnabled(event.target.checked)}
              disabled={saving}
            />
            <span>
              <strong>
                Text to speech
                {option.family === "sarvam" ? " (Bulbul)" : " (Timbre)"}
              </strong>
              <small>Interviewer questions are voiced by the provider.</small>
            </span>
          </label>
          {sttEnabled !== ttsEnabled ? (
            <p className="field-hint">
              Only one speech capability is selected. The other falls back to
              the local model on the next turn.
            </p>
          ) : null}
        </fieldset>
      ) : null}
      <p className="field-hint">
        {!parsed
          ? "Enter a base URL to see whether this profile leaves the device."
          : sendsDataOffDevice
            ? isSpeech
              ? "This profile sends candidate audio and interview text to the address above."
              : "This profile sends interview text to the address above."
            : "This profile stays on loopback."}
      </p>
      <span className="item-actions">
        <Button
          variant="secondary"
          onClick={() => void checkKey()}
          disabled={saving || probing || (!key.trim() && !loopback)}
        >
          {probing ? "Checking…" : "Test connection"}
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Adding..." : "Add provider"}
        </Button>
      </span>
      {probing && <Notice>Checking the key with {option.label}…</Notice>}
      {!probing && probe && (
        <Notice
          tone={
            probe.authenticated === false
              ? "error"
              : !probe.reachable
                ? "warn"
                : "info"
          }
        >
          {probe.message}
          {probe.models && probe.models.length > 0
            ? ` Pick a model from the suggestions below.`
            : ""}
        </Notice>
      )}
    </form>
  );
}