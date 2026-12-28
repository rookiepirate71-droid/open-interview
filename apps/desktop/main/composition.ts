import { join } from "node:path";
import { existsSync } from "node:fs";
import { app, safeStorage } from "electron";
import {
  createLocalOpeningQuestion,
  createLocalProviders,
  createLocalScorer,
  listLocalOllamaModels,
  unloadOllamaModel,
} from "../../../packages/providers/src/localProviders";
import { vocabularyPrompt, type Workspace } from "../../../packages/shared/src/workspace";
import { FileRubricStore, defaultStorePath } from "./dataStore";
import { FileSessionStore, defaultSessionStorePath } from "./sessionStore";
import { createEncryptedCodec } from "./storeEncryption";
import { ProviderStore } from "./providerStore";
import { ModelStore } from "./modelStore";
import { createSafeStorageModelCipher } from "./modelCipher";
import { StorageManager } from "./storageManager";
import { createSession, type InterviewSession } from "./session";
import { loadWorkspace } from "./workspaceLoader";
import { readProviderOptions, type ProviderOptions } from "./providerOptions";
import { createRubricService, type RubricService } from "./rubricService";
import { createSessionService, type SessionService } from "./sessionService";
import {
  createRoutedProviders,
  type RouteCandidate,
  type RouteFailure,
  type RoutedProviders,
} from "../../../packages/providers/src/roleRouter";
import { routeLimitsFor } from "../../../packages/providers/src/providerLimits";
import { probeLocalService } from "../../../packages/providers/src/detect";
import { createOpenAiCompatInterviewer, createOpenAiCompatBrain, type OpenAiCompatBrain } from "../../../packages/providers/src/openaiCompat";
import { createGnaniSpeech } from "../../../packages/providers/src/gnaniProviders";
import { createSarvamSpeech } from "../../../packages/providers/src/sarvamProviders";
import {
  buildInterviewSystemPrompt,
  buildOpeningSystemPrompt,
  buildScoringSystemPrompt,
  type InterviewPromptContext,
} from "../../../packages/providers/src/localPrompts";
import type { VoiceTurnDependencies } from "../../../packages/engine/src/runVoiceTurn";
import type { QuestionDirective } from "../../../packages/engine/src/interviewFlow";
import type { CompetencyJudge } from "../../../packages/engine/src/scoreInterview";
import type { InterviewBrain, ProviderProfileView } from "../../../packages/shared/src/desktopApi";
import type { Rubric } from "../../../packages/shared/src/rubric";
import { probeProvider } from "./providerProbe";
import { systemProxyFetch } from "./systemFetch";

/** A wedged local model must not hold an interview turn open forever. */
const turnTimeoutMs = 30_000;
/**
 * Scoring runs one model call per covered competency, so it needs a budget of
 * its own: a single turn's timeout would expire partway through and leave the
 * rest of the interview unscored.
 */
const scoringTimeoutMs = 180_000;

export type AppComposition = {
  workspace: Workspace;
  rubricStore: FileRubricStore;
  sessionStore: FileSessionStore;
  providerStore: ProviderStore;
  modelStore: ModelStore;
  storage: StorageManager;
  rubricService: RubricService;
  sessionService: SessionService;
  interview: InterviewSession;
  providerOptions: ProviderOptions;
  /** Re-read provider profiles and keys after Settings adds or removes one. */
  refreshProviders(): Promise<void>;
};

/**
 * Builds every long-lived service once, in dependency order, so the IPC layer
 * and the window can be given finished objects instead of reaching for
 * module-level singletons.
 */
export async function composeApp(userData: string): Promise<AppComposition> {
  const rubricStore = new FileRubricStore(defaultStorePath(userData));
  const sessionStore = new FileSessionStore(
    defaultSessionStorePath(userData),
    undefined,
    createEncryptedCodec(safeStorage),
  );
  const storage = new StorageManager({
    rubricStore,
    sessionStore,
    rubricStorePath: defaultStorePath(userData),
    sessionStorePath: defaultSessionStorePath(userData),
  });
  const providerStore = new ProviderStore({
    filePath: join(userData, "data", "providers.json"),
  });
  const modelCipher = (() => {
    try {
      return safeStorage.isEncryptionAvailable()
        ? createSafeStorageModelCipher({
            safeStorage,
            keyPath: join(userData, "models", "model-key.bin"),
          })
        : undefined;
    } catch {
      return undefined;
    }
  })();
  if (!modelCipher) {
    console.warn(
      "model store: OS keychain unavailable; downloaded models are owner-only but not encrypted",
    );
  }
  const modelManifestPath =
    !app.isPackaged && process.env.OPEN_INTERVIEW_MODEL_MANIFEST
      ? process.env.OPEN_INTERVIEW_MODEL_MANIFEST
      : ([
          join(app.getAppPath(), "models.json"),
          join(process.cwd(), "models.json"),
        ].find((candidate) => existsSync(candidate)) ??
        join(app.getAppPath(), "models.json"));
  const modelStore = new ModelStore({
    manifestPath: modelManifestPath,
    rootDir: join(userData, "models"),
    ...(modelCipher ? { cipher: modelCipher } : {}),
  });
  const workspace = await loadWorkspace(userData);
  for (const problem of workspace.problems) {
    console.warn(`workspace: ${problem}`);
  }

  const providerOptions = readProviderOptions();
  const scoringSamples = Number.parseInt(
    process.env.OPEN_CHAKRA_SCORING_SAMPLES ?? "1",
    10,
  );
  const samples =
    Number.isInteger(scoringSamples) && scoringSamples >= 1 && scoringSamples <= 5
      ? scoringSamples
      : 1;
  const rubricService = createRubricService({
    store: rubricStore,
    workspace,
    providerOptions: () => providerOptions,
  });
  const sessionService = createSessionService(sessionStore);

  // One router per brain, kept for the life of the session so health and
  // spend state survive across turns. A new brain starts with clean state.
  const routers = new Map<string, RoutedProviders>();
  /** Provider profiles last read from disk, for labels and readiness checks. */
  let providerViews = new Map<string, ProviderProfileView>();

  type CloudBrain = {
    label: string;
    model: string;
    evaluatorModel: string;
    openingQuestion: OpenAiCompatBrain["openingQuestion"];
    judge: OpenAiCompatBrain["judge"];
  };

  type CloudCandidates = {
    llm: RouteCandidate<VoiceTurnDependencies["interviewer"]>[];
    stt: RouteCandidate<VoiceTurnDependencies["speechToText"]>[];
    tts: RouteCandidate<VoiceTurnDependencies["textToSpeech"]>[];
    brains: Map<string, CloudBrain>;
  };

  const emptyCloudCandidates = (): CloudCandidates => ({
    llm: [],
    stt: [],
    tts: [],
    brains: new Map(),
  });

  /**
   * Profiles are stored by Settings; this turns the ones that are actually
   * usable into router candidates. The workspace localOnly policy still wins:
   * when it is true nothing here is built and no key is read.
   */
  async function loadCloudCandidates(): Promise<CloudCandidates> {
    const candidates = emptyCloudCandidates();
    if (workspace.localOnly) return candidates;

    let profiles;
    try {
      profiles = await providerStore.list();
    } catch (error) {
      console.warn(
        `providers: could not read the provider list: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
      return candidates;
    }
    providerViews = new Map(profiles.map((profile) => [profile.id, profile]));

    for (const profile of profiles) {
      let key: string | undefined;
      try {
        key = await providerStore.keyFor(profile.id);
      } catch (error) {
        console.warn(
          `providers: could not read the key for ${profile.id}: ${
            error instanceof Error ? error.message : "unknown error"
          }`,
        );
        continue;
      }
      if (!key && profile.dataLeavesDevice) continue;

      const isSarvamChat = (() => {
        try {
          return new URL(profile.baseUrl).hostname === "api.sarvam.ai";
        } catch {
          return false;
        }
      })();

      if (
        profile.family === "openai-compat" &&
        profile.capabilities.llm &&
        profile.models.interviewer
      ) {
        const compat = {
          baseUrl: profile.baseUrl,
          ...(key ? { apiKey: key } : {}),
          label: profile.label,
          ...(isSarvamChat
            ? { apiKeyHeader: "api-subscription-key" as const }
            : {}),
          structuredOutput: profile.capabilities.structuredOutput,
          redactSystemPrompt: profile.dataLeavesDevice,
          fetcher: systemProxyFetch,
        };
        const interviewerModel = profile.models.interviewer;
        const evaluatorModel =
          profile.models.evaluator ?? interviewerModel;
        candidates.llm.push({
          id: profile.id,
          location: profile.dataLeavesDevice ? "cloud" : "local",
          model: interviewerModel,
          engine: profile.family,
          parameters: {
            provider: profile.label,
            baseUrl: profile.baseUrl,
          },
          adapter: createOpenAiCompatInterviewer({
            ...compat,
            model: interviewerModel,
          }),
          probe: async () => {
            const result = await probeProvider(profile, key, {
              fetcher: systemProxyFetch,
              mode: "reachability",
            });
            return {
              reachable: result.reachable,
              ttftMs: result.latencyMs,
              ...(result.reachable ? {} : { reason: result.message }),
            };
          },
          limits: routeLimitsFor(profile, "llm", interviewerModel),
        });

        const openingBrain = createOpenAiCompatBrain({
          ...compat,
          model: interviewerModel,
        });
        const scoringBrain = createOpenAiCompatBrain({
          ...compat,
          model: evaluatorModel,
        });
        candidates.brains.set(profile.id, {
          label: profile.label,
          model: interviewerModel,
          evaluatorModel,
          openingQuestion: openingBrain.openingQuestion,
          judge: scoringBrain.judge,
        });
      }

      if (
        (profile.family === "speech" || profile.family === "sarvam") &&
        key &&
        (profile.capabilities.stt || profile.capabilities.tts)
      ) {
        const gnaniSttModel = profile.models.stt?.startsWith("prisma-")
          ? profile.models.stt
          : undefined;
        const speech =
          profile.family === "sarvam"
            ? createSarvamSpeech({
                apiKey: key,
                baseUrl: profile.baseUrl,
                fetcher: systemProxyFetch,
              })
            : createGnaniSpeech({
                apiKey: key,
                baseUrl: profile.baseUrl,
                ...(gnaniSttModel ? { sttModel: gnaniSttModel } : {}),
                fetcher: systemProxyFetch,
              });
        const probe = async () => {
          const result = await probeProvider(profile, key, {
            fetcher: systemProxyFetch,
            mode: "reachability",
          });
          return {
            reachable: result.reachable,
            ttftMs: result.latencyMs,
            ...(result.reachable ? {} : { reason: result.message }),
          };
        };
        const sttModel =
          profile.family === "sarvam"
            ? (profile.models.stt ?? "saaras:v4")
            : (gnaniSttModel ?? "prisma-v2.5");
        const ttsModel =
          profile.family === "sarvam"
            ? (profile.models.tts ?? "bulbul:v3")
            : "timbre-v2.5";
        if (profile.capabilities.stt) {
          candidates.stt.push({
            id: `${profile.id}-stt`,
            location: "cloud",
            model: sttModel,
            engine: profile.family,
            parameters: { provider: profile.label },
            adapter: speech.speechToText,
            probe,
            limits: routeLimitsFor(profile, "stt", sttModel),
          });
        }
        if (profile.capabilities.tts) {
          candidates.tts.push({
            id: `${profile.id}-tts`,
            location: "cloud",
            model: ttsModel,
            engine: profile.family,
            parameters: { provider: profile.label },
            adapter: speech.textToSpeech,
            probe,
            limits: routeLimitsFor(profile, "tts", ttsModel),
          });
        }
      }
    }

    return candidates;
  }

  let cloudCandidates = await loadCloudCandidates();

  async function refreshProviders(): Promise<void> {
    cloudCandidates = await loadCloudCandidates();
    routers.clear();
  }

  /**
   * One line per failed provider attempt. It carries the stage, the provider
   * and the classified failure, never the prompt or the answer, so a lockout
   * can be traced without writing interview content to a log.
   */
  function logRouteFailure(failure: RouteFailure): void {
    const { role, kind, message, candidateId: provider } = failure;
    console.warn(`route: ${role} ${provider} ${kind}: ${message}`);
  }

  function routerKey(brain: InterviewBrain): string {
    return brain.kind === "local"
      ? `local:${brain.model}`
      : `provider:${brain.providerId}`;
  }

  function localModelFor(brain: InterviewBrain): string | undefined {
    return brain.kind === "local" ? brain.model : brain.fallbackModel;
  }

  function brainLabel(brain: InterviewBrain): string {
    if (brain.kind === "local") {
      return brain.model;
    }
    const profile = providerViews.get(brain.providerId);
    if (!profile) {
      return brain.providerId;
    }
    const model = profile.models.evaluator ?? profile.models.interviewer;
    return model ? `${profile.label} · ${model}` : profile.label;
  }

  function promptContextFor(
    rubric: Rubric,
    sourceText?: string,
    candidateBrief?: string,
  ): InterviewPromptContext {
    return {
      role: rubric.role,
      level: rubric.level,
      ...(rubric.seniority?.band
        ? { seniorityBand: rubric.seniority.band }
        : {}),
      competencies: rubric.competencies.map((competency) => ({
        name: competency.name,
        weight: competency.weight,
      })),
      ...(sourceText ? { jobDescription: sourceText } : {}),
      ...(candidateBrief ? { candidateBrief } : {}),
    };
  }

  function systemPromptFor(
    rubric: Rubric,
    sourceText?: string,
    candidateBrief?: string,
  ): string {
    return buildInterviewSystemPrompt(
      promptContextFor(rubric, sourceText, candidateBrief),
    );
  }

  function openingSystemPromptFor(
    rubric: Rubric,
    sourceText?: string,
    candidateBrief?: string,
  ): string {
    return buildOpeningSystemPrompt(
      promptContextFor(rubric, sourceText, candidateBrief),
    );
  }

  function scoringSystemPromptFor(
    rubric: Rubric,
    _sourceText?: string,
    _candidateBrief?: string,
  ): string {
    // Scoring uses role, level and competencies only. The candidate brief and
    // full JD are question-routing context; using them in scoring would let a
    // polished resume or a job ad bias the evidence judgment.
    return buildScoringSystemPrompt(promptContextFor(rubric));
  }

  function providersFor(brain: InterviewBrain) {
    const cacheKey = routerKey(brain);
    let router = routers.get(cacheKey);
    if (!router) {
      const localModel = localModelFor(brain);
      const local = createLocalProviders({
        model: localModel || "local",
        ...providerOptions,
      });
      const llm: RouteCandidate<VoiceTurnDependencies["interviewer"]>[] =
        brain.kind === "provider"
          ? cloudCandidates.llm.filter(
              (candidate) => candidate.id === brain.providerId,
            )
          : [];
      if (brain.kind === "provider" && llm.length === 0 && !localModel) {
        throw new Error(
          "The selected cloud brain is no longer configured. Choose another brain.",
        );
      }
      if (localModel) {
        llm.push({
          id: "local-ollama",
          location: "local",
          model: localModel,
          engine: "ollama",
          parameters: {
            temperature: 0.35,
            maxTokens: 120,
            numCtx: 8192,
            seed: 42,
          },
          seed: 42,
          adapter: local.interviewer,
          probe: async () => {
            const probe = await probeLocalService("ollama", providerOptions);
            return {
              reachable: probe.reachable,
              ttftMs: probe.latencyMs,
              ...(probe.reachable ? {} : { reason: probe.detail }),
            };
          },
        });
      }
      router = createRoutedProviders({
        candidates: {
          stt: [
            ...cloudCandidates.stt,
            {
              id: "local-whisper",
              location: "local",
              model: "whisper.cpp",
              engine: "whisper.cpp",
              parameters: {
                responseFormat: "json",
                temperature: 0,
                noSpeechThreshold: 0.6,
              },
              adapter: local.speechToText,
              probe: async () => {
                const probe = await probeLocalService("whisper", providerOptions);
                return {
                  reachable: probe.reachable,
                  ttftMs: probe.latencyMs,
                  ...(probe.reachable ? {} : { reason: probe.detail }),
                };
              },
            },
          ],
          llm,
          tts: [
            ...cloudCandidates.tts,
            {
              id: "local-piper",
              location: "local",
              model: "piper",
              engine: "piper",
              parameters: { format: "wav" },
              adapter: local.textToSpeech,
              probe: async () => {
                const probe = await probeLocalService("piper", providerOptions);
                return {
                  reachable: probe.reachable,
                  ttftMs: probe.latencyMs,
                  ...(probe.reachable ? {} : { reason: probe.detail }),
                };
              },
            },
          ],
        },
        policy: { localOnly: workspace.localOnly },
        onFailure: logRouteFailure,
      });
      routers.set(cacheKey, router);
    }
    return router.providers;
  }

  async function assertBrainReady(brain: InterviewBrain): Promise<void> {
    if (brain.kind === "local") {
      const installed = await listLocalOllamaModels(providerOptions);
      if (!installed.includes(brain.model)) {
        throw new Error(
          `"${brain.model}" is not installed on this device. Pull it in Ollama, then retry.`,
        );
      }
      return;
    }
    if (workspace.localOnly) {
      throw new Error(
        "This workspace is local-only, so a cloud brain cannot be selected.",
      );
    }
    const profile = providerViews.get(brain.providerId);
    if (!profile) {
      throw new Error(
        "That cloud brain is no longer configured. Choose another brain in Settings.",
      );
    }
    if (!profile.capabilities.llm || !profile.models.interviewer) {
      throw new Error(
        "That provider cannot run the interview brain. Add a model for it in Settings.",
      );
    }
    let key: string | undefined;
    try {
      key = await providerStore.keyFor(profile.id);
    } catch {
      throw new Error(
        "The key for that cloud brain could not be read from the OS keychain.",
      );
    }
    if (!key && profile.dataLeavesDevice) {
      throw new Error(
        "Add a key for that cloud brain before starting the interview.",
      );
    }
    if (!cloudCandidates.brains.has(brain.providerId)) {
      throw new Error(
        "That cloud brain could not be prepared. Check its URL and model in Settings.",
      );
    }
  }

  function judgeFor(
    brain: InterviewBrain,
    systemPrompt?: string,
  ): CompetencyJudge {
    if (brain.kind === "provider") {
      const cloud = cloudCandidates.brains.get(brain.providerId);
      if (!cloud) {
        return {
          async judge() {
            throw new Error(
              "The selected cloud brain is no longer available for scoring.",
            );
          },
        };
      }
      return {
        judge: (input, options) =>
          cloud.judge(input, {
            signal: options.signal,
            systemPrompt,
          }),
      };
    }

    return createLocalScorer({
      model: brain.model,
      systemPrompt,
      ...providerOptions,
      samples,
    });
  }

  async function openingQuestion(
    brain: InterviewBrain,
    directive: QuestionDirective,
    signal?: AbortSignal,
    systemPrompt?: string,
  ): Promise<string> {
    if (brain.kind === "provider") {
      const cloud = cloudCandidates.brains.get(brain.providerId);
      if (cloud) {
        try {
          return await cloud.openingQuestion(directive, {
            signal,
            systemPrompt,
          });
        } catch (error) {
          if (signal?.aborted || !brain.fallbackModel) {
            throw error;
          }
          console.warn(
            `brain: ${cloud.label} could not open the interview; using ${brain.fallbackModel}.`,
          );
        }
      }
    }
    const model = localModelFor(brain);
    if (!model) {
      throw new Error(
        "No interview brain is available. Choose a local model or a wired cloud provider.",
      );
    }
    return createLocalOpeningQuestion({
      model,
      directive,
      signal,
      systemPrompt,
      ...providerOptions,
    });
  }

  const interview = createSession({
    resolveRubric: rubricService.resolveRubric,
    assertBrainReady,
    providersFor,
    unloadBrain: async (brain) => {
      routers.delete(routerKey(brain));
      const model = localModelFor(brain);
      if (model) {
        await unloadOllamaModel({ model, ...providerOptions });
      }
    },
    judgeFor,
    openingQuestion,
    systemPromptFor,
    openingSystemPromptFor,
    scoringSystemPromptFor,
    brainLabel,
    speechPrompt: () => vocabularyPrompt(workspace.vocabulary),
    routeAudit: (brain) =>
      (routers.get(routerKey(brain))?.diagnostics().audit ?? []).map((entry) => ({
        role: entry.role,
        providerId: entry.candidateId,
        location: entry.location,
        ...(entry.model ? { model: entry.model } : {}),
        ...(entry.engine ? { engine: entry.engine } : {}),
        ...(entry.parameters ? { parameters: entry.parameters } : {}),
        ...(entry.seed !== undefined ? { seed: entry.seed } : {}),
        durationMs: entry.durationMs,
        outcome: entry.outcome,
      })),
    saveCompleted: (record) =>
      record.practice ? Promise.resolve() : sessionStore.save(record),
    turnTimeoutMs,
    scoringTimeoutMs,
    log: (event) => {
      const parts = [`stage=${event.stage}`];
      if (typeof event.durationMs === "number") {
        parts.push(`${event.durationMs}ms`);
      }
      if (event.detail) {
        parts.push(event.detail);
      }
      console.warn(`interview: ${parts.join(" ")}`);
    },
  });

  return {
    workspace,
    rubricStore,
    sessionStore,
    providerStore,
    modelStore,
    storage,
    rubricService,
    sessionService,
    interview,
    providerOptions,
    refreshProviders,
  };
}
