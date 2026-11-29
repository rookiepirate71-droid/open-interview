import { useEffect, useState } from "react";
import type {
  FullBenchmark,
  DesktopApi,
  ModelDownloadProgress,
  ModelStorageView,
  ProviderProfileView,
} from "../../../../../packages/shared/src/desktopApi";
import { suggestTier } from "../../../../../packages/shared/src/deviceTier";
import type { LocalStackReport } from "../../../../../packages/providers/src/detect";
import { Button, Chip, DefinitionRow, Notice, Panel } from "../ui/components";
import { ProviderSetup } from "../ui/ProviderSetup";
import { strings } from "../ui/strings";
import { useStore } from "../ui/storeContext";

const steps = ["Privacy", "Hardware", "Backend", "Models", "Benchmark", "Test"] as const;
type Step = (typeof steps)[number];

const serviceNames: Record<string, string> = {
  ollama: "Ollama (language model)",
  whisper: "whisper.cpp (speech recognition)",
  piper: "Piper (speech output)",
};

function formatBytes(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.round(bytes / 1024 ** 2)} MB`;
}

function avxLabel(avx: string): string {
  switch (avx) {
    case "avx2":
      return "AVX2";
    case "avx":
      return "AVX";
    case "none":
      return "Not available";
    default:
      return "Not reported on this platform";
  }
}

function gpuLabel(gpu: LocalStackReport["device"]["gpu"]): string {
  if (gpu.status !== "detected") {
    return "Not reported by the GPU driver";
  }
  return [gpu.vendor, gpu.device, gpu.driver ? `driver ${gpu.driver}` : undefined]
    .filter(Boolean)
    .join(" · ") || "Detected";
}

function benchmarkVerdict(result: FullBenchmark): {
  label: string;
  tone: "live" | "neutral" | "warn";
} {
  const verdict = result.turn.verdict;
  if (verdict === "fast") return { label: "fast", tone: "live" };
  if (verdict === "usable") return { label: "usable", tone: "neutral" };
  if (verdict === "slow") return { label: "slow", tone: "warn" };
  return { label: "unavailable", tone: "warn" };
}

function stageDetail(probe: {
  reachable: boolean;
  latencyMs: number;
  detail: string;
}): string {
  return probe.reachable
    ? `${Math.round(probe.latencyMs)} ms · ${probe.detail}`
    : probe.detail;
}

export function SetupScreen({
  api,
  onOpenLegal,
}: {
  api: DesktopApi;
  onOpenLegal?: () => void;
}) {
  const { state, dispatch } = useStore();
  const [step, setStep] = useState<Step>("Privacy");
  const [stack, setStack] = useState<LocalStackReport | undefined>(state.stack);
  const [benchmark, setBenchmark] = useState<FullBenchmark | undefined>();
  const [benchmarkNote, setBenchmarkNote] = useState<string | undefined>();
  const [modelAssets, setModelAssets] = useState<ModelStorageView | undefined>();
  const [modelNote, setModelNote] = useState<string | undefined>();
  const [downloading, setDownloading] = useState<string | undefined>();
  const [downloadProgress, setDownloadProgress] = useState<
    ModelDownloadProgress | undefined
  >();
  const [providers, setProviders] = useState<ProviderProfileView[]>([]);
  const [keychainReady, setKeychainReady] = useState(true);
  const benchmarkModel = state.selectedModel || stack?.recommendedModel;

  async function refreshProviders() {
    try {
      setProviders(await api.listProviders());
    } catch {
      setProviders([]);
    }
    try {
      setKeychainReady(await api.keychainAvailable());
    } catch {
      setKeychainReady(false);
    }
  }

  async function refreshStack() {
    dispatch({ type: "busy", busy: true });
    try {
      const detected = await api.detectStack();
      setStack(detected);
      dispatch({ type: "stack", stack: detected });
      dispatch({ type: "models", models: detected.models.map((model) => model.name) });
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

  useEffect(() => {
    if (!state.stack) {
      void refreshStack();
    }
    void refreshModelAssets();
    void refreshProviders();
    // Detection is intentionally once per mount unless the user asks again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function refreshModelAssets() {
    try {
      setModelAssets(await api.listModelAssets());
    } catch (error) {
      setModelAssets({
        rootDir: "unavailable",
        installedBytes: 0,
        freeBytes: 0,
        assets: [],
      });
      setModelNote(
        error instanceof Error
          ? error.message
          : "The model store could not be read.",
      );
    }
  }

  async function downloadAsset(id: string) {
    setDownloading(id);
    setDownloadProgress(undefined);
    setModelNote(`Downloading ${id}…`);
    try {
      const storage = await api.downloadModel(id, (progress) => {
        setDownloadProgress(progress);
      });
      setModelAssets(storage);
      setModelNote("Download complete and SHA-256 verified.");
    } catch (error) {
      setModelNote(
        error instanceof Error ? error.message : "The download failed.",
      );
    } finally {
      setDownloading(undefined);
      setDownloadProgress(undefined);
    }
  }

  async function removeAsset(id: string) {
    setModelNote(`Removing ${id}…`);
    try {
      setModelAssets(await api.removeModel(id));
      setModelNote("Removed.");
    } catch (error) {
      setModelNote(
        error instanceof Error ? error.message : "The model could not be removed.",
      );
    }
  }

  const device = stack?.device;
  const tier = device ? suggestTier(device) : undefined;

  async function runBenchmark() {
    if (!benchmarkModel) {
      setBenchmarkNote("Choose a model in the Models step first.");
      return;
    }
    setBenchmarkNote("Running a synthetic spoken turn…");
    try {
      const result = await api.benchmarkAll(benchmarkModel);
      setBenchmark(result);
      setBenchmarkNote(
        result.turn.reachable
          ? result.turn.detail
          : `The turn did not run: ${result.turn.detail}`,
      );
    } catch (error) {
      setBenchmarkNote(
        error instanceof Error ? error.message : "The benchmark could not run.",
      );
    }
  }

  return (
    <div className="screen">
      <header className="screen-head">
        <p className="eyebrow">First run</p>
        <h1>Set up this device</h1>
      </header>

      <ol className="steps">
        {steps.map((entry) => (
          <li key={entry}>
            <button
              type="button"
              className={entry === step ? "step is-active" : "step"}
              aria-current={entry === step ? "step" : undefined}
              onClick={() => setStep(entry)}
            >
              {entry}
            </button>
          </li>
        ))}
      </ol>

      {step === "Privacy" && (
        <Panel title={strings.consent.title}>
          <p>{strings.consent.body}</p>
          <p className="muted">
            No account and no telemetry. A cloud provider is used only when you
            explicitly choose one as the interview brain on Home; the picker
            shows whether the transcript stays on this device. A local brain
            keeps the transcript and scoring local.
          </p>
          <label className="consent-row">
            <input
              type="checkbox"
              checked={state.consent}
              onChange={(event) => dispatch({ type: "consent", consent: event.target.checked })}
            />
            <span>{strings.consent.label}</span>
          </label>
          {onOpenLegal && (
            <Button onClick={onOpenLegal}>Read the privacy notice and terms</Button>
          )}
        </Panel>
      )}

      {step === "Hardware" && (
        <Panel
          title="Hardware detection"
          actions={
            <Button onClick={() => void refreshStack()} disabled={state.busy}>
              Detect again
            </Button>
          }
        >
          {device ? (
            <>
              <dl className="definitions">
                <DefinitionRow
                  term="CPU"
                  detail={`${device.cpuModel ?? "not reported"} · ${device.cpuCores} cores`}
                />
                <DefinitionRow
                  term="Memory"
                  detail={`${formatBytes(device.totalMemoryBytes)} total · ${formatBytes(device.freeMemoryBytes)} free`}
                />
                <DefinitionRow term="AVX" detail={avxLabel(device.avx)} />
                <DefinitionRow term="GPU" detail={gpuLabel(device.gpu)} />
                <DefinitionRow term="Suggested tier" detail={tier?.label ?? "unknown"} />
              </dl>
              <p className="muted">{tier?.reason}</p>
              <p className="muted">
                These are measured facts. AVX and GPU say “not reported” when the
                platform cannot answer rather than guessing.
              </p>
            </>
          ) : (
            <p className="muted">Detecting this device…</p>
          )}
        </Panel>
      )}

      {step === "Backend" && (
        <Panel
          title="Backend"
          actions={
            <Button onClick={() => void refreshStack()} disabled={state.busy}>
              Check again
            </Button>
          }
        >
          {stack && stack.services.length > 0 ? (
            <dl className="definitions">
              {stack.services.map((service) => (
                <DefinitionRow
                  key={service.service}
                  term={serviceNames[service.service] ?? service.service}
                  detail={`${service.reachable ? "reachable" : "not reachable"} · ${service.latencyMs} ms · ${service.detail}`}
                />
              ))}
            </dl>
          ) : (
            <p className="muted">
              No service report yet. Start Ollama, whisper.cpp and Piper, then
              choose Check again.
            </p>
          )}
          {stack?.ready ? (
            <Chip label="local stack ready" tone="live" />
          ) : (
            <Chip label="local stack not ready" tone="warn" />
          )}
          <ProviderSetup
            api={api}
            providers={providers}
            onProviders={setProviders}
            keychainReady={keychainReady}
            workspaceLocalOnly={state.workspace?.localOnly !== false}
          />
        </Panel>
      )}

      {step === "Models" && (
        <Panel
          title="Models"
          actions={
            <Button
              onClick={() => {
                void refreshStack();
                void refreshModelAssets();
              }}
              disabled={state.busy}
            >
              Refresh models
            </Button>
          }
        >
          {stack?.recommendedModel && (
            <Chip label={`Recommended: ${stack.recommendedModel}`} tone="live" />
          )}
          {stack && stack.ranked.length > 0 ? (
            <ul className="list">
              {stack.ranked.map((entry) => (
                <li key={entry.model.name} className="list-item">
                  <div>
                    <span className="item-title">{entry.model.name}</span>
                    <span className="item-detail">
                      {entry.model.parameterSize || "size unknown"} ·{" "}
                      {entry.model.sizeBytes > 0
                        ? formatBytes(entry.model.sizeBytes)
                        : "disk size unknown"}{" "}
                      · {entry.usable ? "usable" : "not usable"}
                    </span>
                    <span className="item-detail">{entry.reason}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">
              No installed models were reported. Pull one in Ollama, then choose
              Refresh models.
            </p>
          )}

          <h2>Downloadable assets</h2>
          {modelAssets ? (
            <>
              <p className="muted">
                {formatBytes(modelAssets.installedBytes)} installed ·{" "}
                {formatBytes(modelAssets.freeBytes)} free on disk ·{" "}
                {modelAssets.rootDir}
              </p>
              {modelAssets.assets.length > 0 ? (
                <ul className="list">
                  {modelAssets.assets.map((asset) => (
                    <li key={asset.id} className="list-item">
                      <div>
                        <span className="item-title">{asset.label}</span>
                        <span className="item-detail">
                          {asset.kind.toUpperCase()} · {formatBytes(asset.sizeBytes)} ·{" "}
                          {asset.license}
                        </span>
                        <span className="item-detail">
                          {asset.installed
                            ? `Installed · ${formatBytes(asset.installedBytes)}`
                            : "Not installed"}
                        </span>
                      </div>
                      {asset.installed ? (
                        <Button
                          onClick={() => void removeAsset(asset.id)}
                          disabled={downloading !== undefined}
                        >
                          Remove
                        </Button>
                      ) : (
                        <Button
                          onClick={() => void downloadAsset(asset.id)}
                          disabled={downloading !== undefined}
                        >
                          {downloading === asset.id
                            ? `Downloading ${downloadProgress?.percent ?? 0}%`
                            : "Download"}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">No downloadable assets are configured.</p>
              )}
              {modelNote && <p className="muted">{modelNote}</p>}
            </>
          ) : (
            <p className="muted">Reading models.json…</p>
          )}
          <p className="muted">
            Ollama manages its own model files. Downloadable assets are checked
            against the SHA-256 in models.json, resumed from a partial file, and
            stored under the app&apos;s model folder, never in the repository.
          </p>
        </Panel>
      )}

      {step === "Benchmark" && (
        <Panel title="Performance meter">
          <dl className="definitions">
            <DefinitionRow term="Model" detail={benchmarkModel ?? "none selected"} />
            <DefinitionRow
              term="Speech recognition"
              detail={
                benchmark ? stageDetail(benchmark.stt) : "not measured"
              }
            />
            <DefinitionRow
              term="Language model"
              detail={benchmark ? stageDetail(benchmark.llm) : "not measured"}
            />
            <DefinitionRow
              term="Speech output"
              detail={benchmark ? stageDetail(benchmark.tts) : "not measured"}
            />
            <DefinitionRow
              term="Synthetic turn"
              detail={
                benchmark
                  ? `${Math.round(benchmark.turn.totalMs)} ms · ${benchmark.turn.verdict}`
                  : "not measured"
              }
            />
            <DefinitionRow
              term="Verdict"
              detail={benchmark ? benchmarkVerdict(benchmark).label : "not measured"}
            />
          </dl>
          {benchmark && (
            <Chip
              label={benchmarkVerdict(benchmark).label}
              tone={benchmarkVerdict(benchmark).tone}
            />
          )}
          {benchmarkNote && <p className="muted">{benchmarkNote}</p>}
          <Button onClick={() => void runBenchmark()} disabled={state.busy}>
            Run full meter
          </Button>
          <p className="muted">
            This runs one synthetic spoken turn on the local stack: Piper speaks
            a prompt, Whisper transcribes it, Ollama answers, and Piper speaks
            the answer. Each stage is measured separately, so a stopped service
            is named instead of guessed. External providers are tested in
            Settings → Providers and are used for live turns when the workspace
            allows them.
          </p>
        </Panel>
      )}

      {step === "Test" && (
        <Panel title="Test the backend">
          {stack?.ready ? (
            <Chip label="local stack ready" tone="live" />
          ) : (
            <Notice tone="warn">
              Not every local service is ready. You can still build a rubric; the
              interview needs speech recognition and a usable model.
            </Notice>
          )}
          <p className="muted">
            Build a rubric from a job description to exercise the local model
            end to end, then run a short interview.
          </p>
          <Button
            variant="primary"
            onClick={() => dispatch({ type: "screen", screen: "intake" })}
          >
            Build a rubric
          </Button>
          <p className="muted">
            The Benchmark step runs the same STT, LLM, and TTS services this
            interview will use, so a working turn there is the readiness test.
          </p>
        </Panel>
      )}

      {state.error && <Notice tone="error">{state.error}</Notice>}
    </div>
  );
}
