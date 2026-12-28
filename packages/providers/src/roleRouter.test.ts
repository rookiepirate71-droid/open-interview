import { describe, expect, it } from "vitest";
import type { ConversationMessage } from "../../engine/src/runVoiceTurn";
import { ProviderError } from "../../shared/src/providerChain";
import {
  createRoutedProviders,
  redactForExternal,
  RouteShedError,
  type RouteCandidate,
  type RouteHealth,
} from "./roleRouter";

function sttAdapter(text = "answer") {
  return {
    async transcribe() {
      return { text };
    },
  };
}

function llmAdapter(reply = "next question", onCall?: () => void) {
  return {
    async respond(
      _messages: ConversationMessage[],
      options: { onFirstToken?: () => void },
    ) {
      onCall?.();
      options.onFirstToken?.();
      return reply;
    },
  };
}

function ttsAdapter() {
  return {
    async synthesize() {
      return new Uint8Array([9, 9]);
    },
  };
}

function candidate<T>(
  id: string,
  location: "local" | "cloud",
  adapter: T,
  probe?: () => Promise<RouteHealth>,
): RouteCandidate<T> {
  return { id, location, adapter, ...(probe ? { probe } : {}) };
}

const healthy = async (): Promise<RouteHealth> => ({ reachable: true });

describe("createRoutedProviders", () => {
  it("routes each component independently instead of one global switch", async () => {
    const router = createRoutedProviders({
      policy: { localOnly: false },
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [candidate("cloud-llm", "cloud", llmAdapter())],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });

    expect(await router.select("stt")).toBe("local-whisper");
    expect(await router.select("llm")).toBe("cloud-llm");
    expect(await router.select("tts")).toBe("local-piper");
  });

  it("never selects a cloud candidate under a local-only policy", async () => {
    let cloudCalled = false;
    const router = createRoutedProviders({
      policy: { localOnly: true },
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [
          candidate(
            "cloud-llm",
            "cloud",
            llmAdapter("cloud", () => {
              cloudCalled = true;
            }),
          ),
          candidate("local-llm", "local", llmAdapter("local")),
        ],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });

    await expect(router.select("llm")).resolves.toBe("local-llm");
    expect(cloudCalled).toBe(false);
  });

  it("fails over when a health probe says the first candidate is down", async () => {
    let firstCalled = false;
    const router = createRoutedProviders({
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [
          candidate(
            "local-a",
            "local",
            llmAdapter("a", () => {
              firstCalled = true;
            }),
            async () => ({ reachable: false }),
          ),
          candidate("local-b", "local", llmAdapter("b"), healthy),
        ],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });

    const reply = await router.providers.interviewer.respond([], {});
    expect(reply).toBe("b");
    expect(firstCalled).toBe(false);
  });

  it("fails over on a GPU out-of-memory error", async () => {
    const router = createRoutedProviders({
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [
          candidate("local-a", "local", {
            async respond() {
              throw new Error("CUDA out of memory");
            },
          }, healthy),
          candidate("local-b", "local", llmAdapter("b"), healthy),
        ],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });

    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("b");
    expect(router.diagnostics().audit[0]).toMatchObject({
      candidateId: "local-a",
      outcome: "failed",
    });
  });

  it("fails over on queue depth, error-rate, and TTFT triggers", async () => {
    for (const health of [
      { reachable: true, queueDepth: 9 },
      { reachable: true, errorRate: 0.9 },
      { reachable: true, ttftMs: 9_000 },
    ] satisfies RouteHealth[]) {
      const router = createRoutedProviders({
        candidates: {
          stt: [candidate("local-whisper", "local", sttAdapter())],
          llm: [
            candidate("local-a", "local", llmAdapter("a"), async () => health),
            candidate("local-b", "local", llmAdapter("b"), healthy),
          ],
          tts: [candidate("local-piper", "local", ttsAdapter())],
        },
      });

      await expect(router.providers.interviewer.respond([], {})).resolves.toBe("b");
    }
  });

  it("prefers the next candidate after a measured TTFT over the threshold", async () => {
    let clock = 0;
    let firstCalls = 0;
    const router = createRoutedProviders({
      now: () => clock,
      policy: { maxTtftMs: 1_000 },
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [
          candidate("local-a", "local", {
            async respond() {
              firstCalls += 1;
              clock += 2_000;
              return "a";
            },
          }, healthy),
          candidate("local-b", "local", llmAdapter("b"), healthy),
        ],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });

    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("a");
    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("b");
    expect(firstCalls).toBe(1);
    expect(router.diagnostics().audit[0].outcome).toBe("degraded");
  });

  it("enforces a hard cloud budget before the call", async () => {
    let cloudCalled = false;
    const router = createRoutedProviders({
      policy: {
        localOnly: false,
        maxCloudSpendPerSessionUsd: 0.001,
        cloudPricePer1kTokensUsd: 0.002,
      },
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [
          candidate(
            "cloud-llm",
            "cloud",
            llmAdapter("cloud", () => {
              cloudCalled = true;
            }),
          ),
        ],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });

    await expect(router.providers.interviewer.respond([], {})).rejects.toThrow(
      /budget/i,
    );
    expect(cloudCalled).toBe(false);
  });

  it("does not charge speech audio against the language-model token budget", async () => {
    const router = createRoutedProviders({
      policy: {
        localOnly: false,
        maxCloudSpendPerTurnUsd: 0.001,
        maxCloudSpendPerSessionUsd: 0.001,
        cloudPricePer1kTokensUsd: 0.002,
      },
      candidates: {
        stt: [candidate("cloud-stt", "cloud", sttAdapter())],
        llm: [candidate("local-llm", "local", llmAdapter())],
        tts: [
          candidate("cloud-tts", "cloud", {
            async synthesize() {
              return new Uint8Array(100_000);
            },
          }),
        ],
      },
    });

    await expect(
      router.providers.speechToText.transcribe(
        {
          data: new Uint8Array([1]),
          contentType: "audio/wav",
          sampleRateHz: 16_000,
          channels: 1,
        },
        {},
      ),
    ).resolves.toEqual({ text: "answer" });
    await expect(
      router.providers.textToSpeech.synthesize("hello", {}),
    ).resolves.toHaveLength(100_000);
    expect(router.diagnostics().cloudSpendUsd).toBe(0);
  });

  it("sheds load with an honest wait message instead of hanging", async () => {
    let calls = 0;
    const router = createRoutedProviders({
      policy: { maxRequestsPerMinute: 1, maxQueueWaitMs: 1 },
      sleep: async () => undefined,
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [
          candidate("local-a", "local", llmAdapter("a", () => {
            calls += 1;
          }), healthy),
        ],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });

    await router.providers.interviewer.respond([], {});
    await expect(router.providers.interviewer.respond([], {})).rejects.toThrow(
      RouteShedError,
    );
    expect(calls).toBe(1);
    expect(router.diagnostics().shed).toBe(1);
  });

  it("requires healthy probes before failing back, so traffic does not flap", async () => {
    let clock = 0;
    let aHealthy = true;
    let aCalls = 0;
    const a: RouteCandidate<ReturnType<typeof llmAdapter>> = candidate(
      "local-a",
      "local",
      {
        async respond() {
          aCalls += 1;
          throw new Error("local inference failed");
        },
      },
      async () => ({ reachable: aHealthy }),
    );
    const router = createRoutedProviders({
      now: () => clock,
      policy: { cooldownMs: 10, failureThreshold: 3, failbackSuccesses: 2, maxErrorRate: 1 },
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [a, candidate("local-b", "local", llmAdapter("b"), healthy)],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });

    for (let index = 0; index < 3; index += 1) {
      await router.providers.interviewer.respond([], {});
    }
    expect(aCalls).toBe(3);

    clock = 20;
    aHealthy = true;
    // First healthy probe is not enough; the second closes the circuit.
    expect(await router.select("llm")).toBe("local-b");
    expect(await router.select("llm")).toBe("local-a");
  });

  it("redacts identifiers before a cloud payload", async () => {
    let seen: ConversationMessage[] = [];
    const router = createRoutedProviders({
      policy: { localOnly: false },
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [
          candidate("cloud-llm", "cloud", {
            async respond(messages: ConversationMessage[]) {
              seen = messages;
              return "ok";
            },
          }, healthy),
        ],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });

    await router.providers.interviewer.respond(
      [
        {
          role: "candidate",
          content: "Reach me at ada@example.com or +1 555 010 9999.",
        },
      ],
      {},
    );

    expect(seen[0].content).toContain("[email]");
    expect(seen[0].content).toContain("[phone]");
    expect(seen[0].content).not.toContain("ada@example.com");
  });

  it("redacts the cloud system prompt while preserving a local fallback prompt", async () => {
    const prompt = "Job contact ada@example.com; brief phone +1 555 010 9999.";
    const seen: Array<{ location: string; prompt?: string }> = [];
    const router = createRoutedProviders({
      policy: { localOnly: false },
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [
          candidate("cloud", "cloud", {
            async respond(_messages: ConversationMessage[], options: { systemPrompt?: string }) {
              seen.push({ location: "cloud", prompt: options.systemPrompt });
              throw new Error("cloud unavailable");
            },
          }),
          candidate("local", "local", {
            async respond(_messages: ConversationMessage[], options: { systemPrompt?: string }) {
              seen.push({ location: "local", prompt: options.systemPrompt });
              return "local reply";
            },
          }),
        ],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });
    await expect(router.providers.interviewer.respond([], { systemPrompt: prompt })).resolves.toBe("local reply");
    expect(seen).toEqual([
      { location: "cloud", prompt: "Job contact [email]; brief phone +[phone]." },
      { location: "local", prompt },
    ]);
  });

  it("does not start a fallback after the caller cancels the cloud request", async () => {
    const controller = new AbortController();
    let localCalls = 0;
    const router = createRoutedProviders({
      policy: { localOnly: false },
      candidates: {
        stt: [],
        llm: [
          candidate("cloud", "cloud", {
            async respond() {
              controller.abort();
              controller.signal.throwIfAborted();
              return "unreachable";
            },
          }),
          candidate("local", "local", llmAdapter("local reply", () => { localCalls += 1; })),
        ],
        tts: [],
      },
    });
    await expect(router.providers.interviewer.respond([], { signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(localCalls).toBe(0);
  });

  it("records which candidate and model handled each stage", async () => {
    const router = createRoutedProviders({
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [
          {
            ...candidate("local-ollama", "local", llmAdapter(), healthy),
            engine: "ollama",
            parameters: { temperature: 0.35, maxTokens: 120 },
          },
        ],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });

    await router.providers.interviewer.respond([], {});
    expect(router.diagnostics().audit).toMatchObject([
      {
        role: "llm",
        candidateId: "local-ollama",
        location: "local",
        engine: "ollama",
        parameters: { temperature: 0.35, maxTokens: 120 },
        outcome: "ok",
      },
    ]);
    expect(router.diagnostics().selected.llm).toBe("local-ollama");
  });
});

describe("provider failure handling", () => {
  it("does not lock a candidate out for the session after one failed call", async () => {
    let calls = 0;
    const router = createRoutedProviders({
      policy: { localOnly: false },
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [
          candidate("cloud-a", "cloud", {
            async respond() {
              calls += 1;
              if (calls === 1) {
                throw new ProviderError("rejected", "clip too long");
              }
              return "a";
            },
          }, healthy),
        ],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });

    await expect(router.providers.interviewer.respond([], {})).rejects.toThrow(
      /clip too long/,
    );
    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("a");
    expect(calls).toBe(2);
  });

  it("opens a cooldown on an error-rate spike instead of excluding the candidate for good", async () => {
    let clock = 0;
    let failing = true;
    let primaryCalls = 0;
    const router = createRoutedProviders({
      now: () => clock,
      policy: {
        localOnly: false,
        minOutcomesForErrorRate: 2,
        maxErrorRate: 0.5,
        cooldownMs: 100,
        failureThreshold: 99,
        failbackSuccesses: 2,
      },
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [
          candidate("cloud-a", "cloud", {
            async respond() {
              primaryCalls += 1;
              if (failing) throw new ProviderError("server-error", "provider is unwell");
              return "a";
            },
          }, healthy),
          candidate("local-b", "local", llmAdapter("b"), healthy),
        ],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });

    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("b");
    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("b");
    // The rate is now 2/2. The next selection opens the circuit, so the
    // candidate is cooling down rather than permanently skipped.
    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("b");
    expect(primaryCalls).toBe(2);

    clock = 150;
    failing = false;
    // Two healthy probes are required before failback.
    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("b");
    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("a");
    expect(primaryCalls).toBe(3);
  });

  it("honours Retry-After before trying a rate-limited provider again", async () => {
    let clock = 0;
    let healthyAgain = false;
    let primaryCalls = 0;
    const failures: string[] = [];
    const router = createRoutedProviders({
      now: () => clock,
      onFailure: (failure) => failures.push(failure.kind),
      policy: { localOnly: false },
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [
          candidate("cloud-a", "cloud", {
            async respond() {
              primaryCalls += 1;
              if (!healthyAgain) {
                throw new ProviderError("rate-limited", "slow down", 20);
              }
              return "a";
            },
          }, healthy),
          candidate("local-b", "local", llmAdapter("b"), healthy),
        ],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });

    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("b");
    clock = 1_000;
    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("b");
    expect(primaryCalls).toBe(1);

    clock = 21_000;
    healthyAgain = true;
    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("a");
    expect(primaryCalls).toBe(2);
    expect(failures).toEqual(["rate-limited"]);
  });

  it("does not count a request the provider rejects against its health", async () => {
    let calls = 0;
    const router = createRoutedProviders({
      policy: { localOnly: false },
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [
          candidate("cloud-a", "cloud", {
            async respond() {
              calls += 1;
              if (calls === 1) {
                throw new ProviderError("rejected", "bad request");
              }
              return "a";
            },
          }, healthy),
          candidate("local-b", "local", llmAdapter("b"), healthy),
        ],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });

    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("b");
    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("a");
    expect(calls).toBe(2);
  });

  it("paces a cloud candidate to its own requests-per-minute limit", async () => {
    let clock = 0;
    let calls = 0;
    const router = createRoutedProviders({
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      policy: { localOnly: false, maxQueueWaitMs: 5_000 },
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [
          {
            ...candidate("cloud-a", "cloud", {
              async respond() {
                calls += 1;
                return "a";
              },
            }, healthy),
            limits: { requestsPerMinute: 2 },
          },
          candidate("local-b", "local", llmAdapter("b"), healthy),
        ],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });

    await router.providers.interviewer.respond([], {});
    await router.providers.interviewer.respond([], {});

    // The third call would have to wait 60 s, longer than the turn allows, so
    // it fails over instead of stalling the interview.
    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("b");
    expect(calls).toBe(2);

    // Five seconds later the wait fits, so the router paces the call instead.
    clock = 55_000;
    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("a");
    expect(calls).toBe(3);
    expect(clock).toBe(60_000);
  });

  it("stops a candidate at its daily limit", async () => {
    let clock = 0;
    let calls = 0;
    const router = createRoutedProviders({
      now: () => clock,
      policy: { localOnly: false },
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [
          {
            ...candidate("cloud-a", "cloud", {
              async respond() {
                calls += 1;
                return "a";
              },
            }, healthy),
            limits: { requestsPerMinute: 100, requestsPerDay: 2 },
          },
          candidate("local-b", "local", llmAdapter("b"), healthy),
        ],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });

    await router.providers.interviewer.respond([], {});
    await router.providers.interviewer.respond([], {});
    clock = 1_000;
    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("b");
    expect(calls).toBe(2);

    clock = 86_400_001;
    await expect(router.providers.interviewer.respond([], {})).resolves.toBe("a");
    expect(calls).toBe(3);
  });

  it("reports the plain-language reason a local service is down", async () => {
    const router = createRoutedProviders({
      candidates: {
        stt: [candidate("local-whisper", "local", sttAdapter())],
        llm: [
          candidate("local-a", "local", llmAdapter("a"), async () => ({
            reachable: false,
            reason: "Whisper is not running at http://127.0.0.1:8178",
          })),
        ],
        tts: [candidate("local-piper", "local", ttsAdapter())],
      },
    });

    await expect(router.providers.interviewer.respond([], {})).rejects.toThrow(
      /Whisper is not running at http:\/\/127\.0\.0\.1:8178/,
    );
  });
});

describe("redactForExternal", () => {
  it("removes email, phone, URL, IP, and government-ID patterns", () => {
    const redacted = redactForExternal(
      "Mail ada@example.com, call 555-123-4567, see https://example.com/x, host 10.0.0.7, SSN 123-45-6789.",
    );
    expect(redacted).toContain("[email]");
    expect(redacted).toContain("[phone]");
    expect(redacted).toContain("[url]");
    expect(redacted).toContain("[ip]");
    expect(redacted).toContain("[id]");
    expect(redacted).not.toContain("ada@example.com");
  });

  it("leaves ordinary interview prose intact", () => {
    expect(redactForExternal("I cut p99 latency by 40%.")).toBe(
      "I cut p99 latency by 40%.",
    );
  });
});
