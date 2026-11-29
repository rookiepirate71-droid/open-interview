import { describe, expect, it } from "vitest";
import {
  ChainExhaustedError,
  chainDefaults,
  classifyError,
  degradeFrom,
  ProviderError,
  runChain,
  updateCircuit,
  type ChainRole,
  type ProviderChains,
  type ProviderProfile,
} from "./providerChain";

function profile(
  id: string,
  overrides: Partial<ProviderProfile> = {},
): ProviderProfile {
  return {
    id,
    family: "ollama",
    label: id,
    baseUrl: "http://127.0.0.1:11434",
    capabilities: { llm: true, structuredOutput: "schema", streaming: false },
    models: {},
    dataLeavesDevice: false,
    ...overrides,
  };
}

function chains(overrides: Partial<ProviderChains> = {}): ProviderChains {
  return {
    interviewer: [],
    evaluator: [],
    stt: [],
    tts: [],
    ...overrides,
  };
}

/** A clock and sleep the test controls, so nothing actually waits. */
function fakeTimers() {
  let now = 0;
  const waits: number[] = [];
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
    sleep: async (ms: number) => {
      waits.push(ms);
      now += ms;
    },
    waits,
  };
}

describe("classifyError", () => {
  it("passes a ProviderError through untouched", () => {
    const error = new ProviderError("rate-limited", "slow down");

    expect(classifyError(error)).toBe(error);
  });

  it("classifies a network failure as offline", () => {
    expect(classifyError(new Error("fetch failed")).kind).toBe("offline");
    expect(classifyError(new Error("ENOTFOUND ollama")).kind).toBe("offline");
  });

  it("classifies a timeout, including an abort", () => {
    expect(classifyError(new Error("request timed out")).kind).toBe("timeout");
    const abort = new Error("aborted");
    abort.name = "AbortError";
    expect(classifyError(abort).kind).toBe("timeout");
  });

  it("never swallows an unknown cause", () => {
    const error = classifyError(new Error("something unusual"));

    expect(error.kind).toBe("server-error");
    expect(error.message).toBe("something unusual");
  });

  it("classifies a non-Error throw", () => {
    expect(classifyError("nope").kind).toBe("server-error");
  });
});

describe("ProviderError", () => {
  it("marks retryable kinds", () => {
    expect(new ProviderError("timeout", "x").retryable).toBe(true);
    expect(new ProviderError("rate-limited", "x").retryable).toBe(true);
    expect(new ProviderError("server-error", "x").retryable).toBe(true);
  });

  it("does not retry a configuration problem", () => {
    expect(new ProviderError("unauthorized", "x").retryable).toBe(false);
    expect(new ProviderError("unauthorized", "x").isConfiguration).toBe(true);
    expect(new ProviderError("not-found", "x").isConfiguration).toBe(true);
  });

  it("treats offline as non-retryable, because the next call fails the same way", () => {
    expect(new ProviderError("offline", "x").retryable).toBe(false);
  });
});

describe("runChain", () => {
  const role: ChainRole = "interviewer";

  it("uses the first provider that answers", async () => {
    const timers = fakeTimers();
    const result = await runChain(
      {
        profiles: [profile("local"), profile("cloud")],
        chains: chains({ interviewer: ["local", "cloud"] }),
        role,
        ...timers,
      },
      async () => "answer",
    );

    expect(result.value).toBe("answer");
    expect(result.profileId).toBe("local");
    expect(result.failedOver).toBe(false);
    expect(result.attempts).toBe(1);
  });

  it("fails over to the next provider after the retries are spent", async () => {
    const timers = fakeTimers();
    const seen: string[] = [];
    const result = await runChain(
      {
        profiles: [profile("local"), profile("backup")],
        chains: chains({ interviewer: ["local", "backup"] }),
        role,
        ...timers,
      },
      async (current) => {
        seen.push(current.id);
        if (current.id === "local") {
          throw new ProviderError("timeout", "too slow");
        }
        return "answer";
      },
    );

    // Two retries on the first, then one success on the second.
    expect(seen).toEqual(["local", "local", "local", "backup"]);
    expect(result.profileId).toBe("backup");
    expect(result.failedOver).toBe(true);
    expect(result.attempts).toBe(4);
  });

  it("stays on a pinned provider instead of switching mid-turn", async () => {
    const timers = fakeTimers();
    const seen: string[] = [];

    await expect(
      runChain(
        {
          profiles: [profile("local"), profile("backup")],
          chains: chains({ interviewer: ["local", "backup"] }),
          role,
          pinnedProfileId: "local",
          ...timers,
        },
        async (candidate) => {
          seen.push(candidate.id);
          throw new Error("local is down");
        },
      ),
    ).rejects.toBeInstanceOf(ChainExhaustedError);

    expect(seen).toEqual(["local", "local", "local"]);
    expect(seen).not.toContain("backup");
  });

  it("caps cloud spillover at one call per turn", async () => {
    const timers = fakeTimers();
    const seen: string[] = [];

    await expect(
      runChain(
        {
          profiles: [
            profile("local"),
            profile("cloud-a", { dataLeavesDevice: true }),
            profile("cloud-b", { dataLeavesDevice: true }),
          ],
          chains: chains({
            interviewer: ["local", "cloud-a", "cloud-b"],
          }),
          role,
          ...timers,
        },
        async (candidate) => {
          seen.push(candidate.id);
          throw new Error("down");
        },
      ),
    ).rejects.toBeInstanceOf(ChainExhaustedError);

    expect(seen).toEqual(["local", "local", "local", "cloud-a"]);
  });

  it("does not retry a configuration error, and marks the profile", async () => {
    const timers = fakeTimers();
    const seen: string[] = [];
    const result = await runChain(
      {
        profiles: [profile("bad"), profile("good")],
        chains: chains({ interviewer: ["bad", "good"] }),
        role,
        ...timers,
      },
      async (current) => {
        seen.push(current.id);
        if (current.id === "bad") {
          throw new ProviderError("unauthorized", "key rejected");
        }
        return "answer";
      },
    );

    expect(seen).toEqual(["bad", "good"]);
    expect(result.invalidProfiles).toEqual(["bad"]);
    expect(result.profileId).toBe("good");
  });

  it("throws when every provider fails, carrying each cause", async () => {
    const timers = fakeTimers();

    await expect(
      runChain(
        {
          profiles: [profile("a"), profile("b")],
          chains: chains({ interviewer: ["a", "b"] }),
          role,
          ...timers,
        },
        async () => {
          throw new ProviderError("server-error", "500");
        },
      ),
    ).rejects.toThrow(ChainExhaustedError);

    const error = await runChain(
      {
        profiles: [profile("a")],
        chains: chains({ interviewer: ["a"] }),
        role,
        ...timers,
      },
      async () => {
        throw new ProviderError("server-error", "500");
      },
    ).then(
      () => undefined,
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ChainExhaustedError);
    expect((error as ChainExhaustedError).role).toBe("interviewer");
    expect((error as ChainExhaustedError).causes.length).toBeGreaterThan(1);
  });

  it("throws when the chain is empty, so the caller can drop to text mode", async () => {
    const timers = fakeTimers();

    await expect(
      runChain(
        { profiles: [], chains: chains(), role, ...timers },
        async () => "answer",
      ),
    ).rejects.toThrow(ChainExhaustedError);
    expect(degradeFrom(role)).toBe("text");
  });

  it("skips every cloud profile while offline", async () => {
    const timers = fakeTimers();
    const seen: string[] = [];
    const result = await runChain(
      {
        profiles: [
          profile("cloud", { dataLeavesDevice: true }),
          profile("local"),
        ],
        chains: chains({ interviewer: ["cloud", "local"] }),
        role,
        offline: true,
        ...timers,
      },
      async (current) => {
        seen.push(current.id);
        return "answer";
      },
    );

    expect(seen).toEqual(["local"]);
    expect(result.profileId).toBe("local");
  });

  it("fails over at once when the backoff would outlast the deadline", async () => {
    const timers = fakeTimers();
    const seen: string[] = [];
    await runChain(
      {
        profiles: [profile("slow"), profile("quick")],
        chains: chains({ interviewer: ["slow", "quick"] }),
        role,
        turnDeadlineMs: 100,
        ...timers,
      },
      async (current) => {
        seen.push(current.id);
        if (current.id === "slow") {
          // A 429 whose Retry-After is longer than the whole turn.
          throw new ProviderError("rate-limited", "slow down", 30);
        }
        return "answer";
      },
    );

    // The 30-second wait cannot fit a 100 ms deadline, so it moves on at once.
    expect(seen).toEqual(["slow", "quick"]);
  });

  it("stops trying once the deadline has passed", async () => {
    const timers = fakeTimers();
    let calls = 0;
    await expect(
      runChain(
        {
          profiles: [profile("a")],
          chains: chains({ interviewer: ["a"] }),
          role,
          turnDeadlineMs: 50,
          now: () => 1_000,
          sleep: async (ms) => {
            // Advance well past the deadline so the guard trips.
            timers.advance(ms + 1_000);
          },
        },
        async () => {
          calls += 1;
          throw new ProviderError("timeout", "too slow");
        },
      ),
    ).rejects.toThrow(ChainExhaustedError);

    expect(calls).toBe(1);
  });

  it("honours Retry-After instead of exponential backoff", async () => {
    const timers = fakeTimers();
    await runChain(
      {
        profiles: [profile("a"), profile("b")],
        chains: chains({ interviewer: ["a", "b"] }),
        role,
        ...timers,
      },
      async (current) => {
        if (current.id === "a") {
          throw new ProviderError("rate-limited", "slow down", 2);
        }
        return "answer";
      },
    );

    expect(timers.waits[0]).toBe(2_000);
  });

  it("skips a provider whose circuit is already open", async () => {
    const timers = fakeTimers();
    const seen: string[] = [];
    const result = await runChain(
      {
        profiles: [profile("a"), profile("b")],
        chains: chains({ interviewer: ["a", "b"] }),
        role,
        openProviders: new Set(["a"]),
        ...timers,
      },
      async (current) => {
        seen.push(current.id);
        return "answer";
      },
    );

    expect(seen).toEqual(["b"]);
    expect(result.profileId).toBe("b");
  });

  it("ignores a chain entry with no matching profile", async () => {
    const timers = fakeTimers();
    const result = await runChain(
      {
        profiles: [profile("real")],
        chains: chains({ interviewer: ["ghost", "real"] }),
        role,
        ...timers,
      },
      async () => "answer",
    );

    expect(result.profileId).toBe("real");
  });
});

describe("updateCircuit", () => {
  it("opens a provider only after the threshold of failures", () => {
    const open = new Set<string>();

    expect(updateCircuit(open, "a", true, 1).justOpened).toBe(false);
    expect(updateCircuit(open, "a", true, 2).justOpened).toBe(false);
    const third = updateCircuit(open, "a", true, chainDefaults.circuitBreakerThreshold);

    expect(third.justOpened).toBe(true);
    expect([...third.open]).toEqual(["a"]);
  });

  it("closes the circuit again on any success", () => {
    const open = new Set(["a"]);

    const closed = updateCircuit(open, "a", false, 0);

    expect([...closed.open]).toEqual([]);
  });

  it("does not re-open a provider that is already open", () => {
    const open = new Set(["a"]);

    expect(updateCircuit(open, "a", true, 9).justOpened).toBe(false);
  });
});

describe("server-directed Retry-After", () => {
  it("waits the whole window the server asked for, not the backoff ceiling", async () => {
    const timers = fakeTimers();
    let attempts = 0;

    await runChain(
      {
        profiles: [profile("local")],
        chains: chains({ interviewer: ["local"] }),
        role: "interviewer",
        now: timers.now,
        sleep: timers.sleep,
        maxRetriesPerProvider: 1,
        // The 30s wait must fit inside the turn, or the deadline ends the chain
        // before the retry rather than after it.
        turnDeadlineMs: 600_000,
      },
      async () => {
        attempts += 1;
        throw new ProviderError("rate-limited", "slow down", 30);
      },
    ).catch(() => undefined);

    expect(attempts).toBe(2);
    // A 30s Retry-After clamped to backoffMaxMs (4s) retries inside the window
    // the server asked us to stay out of, which is the hammering being avoided.
    expect(timers.waits).toEqual([30_000]);
  });

  it("still caps the exponential backoff it chooses itself", async () => {
    const timers = fakeTimers();

    await runChain(
      {
        profiles: [profile("local")],
        chains: chains({ interviewer: ["local"] }),
        role: "interviewer",
        now: timers.now,
        sleep: timers.sleep,
        maxRetriesPerProvider: 4,
        turnDeadlineMs: 600_000,
      },
      async () => {
        throw new ProviderError("server-error", "boom");
      },
    ).catch(() => undefined);

    expect(Math.max(...timers.waits)).toBeLessThanOrEqual(
      chainDefaults.backoffMaxMs,
    );
  });
});

describe("degradeFrom", () => {
  it("drops to text mode when the language model is gone", () => {
    expect(degradeFrom("interviewer")).toBe("text");
    expect(degradeFrom("evaluator")).toBe("text");
    expect(degradeFrom("stt")).toBe("text");
  });

  it("keeps the interview audible through captions when speech output fails", () => {
    expect(degradeFrom("tts")).toBe("captions");
  });

  it("reports no lower mode for speech-to-speech, which the caller handles", () => {
    expect(degradeFrom("s2s")).toBeNull();
  });
});
