import { describe, expect, it } from "vitest";
import {
  detectLocalStack,
  rankModels,
  suggestTier,
  type DeviceProfile,
  type InstalledModel,
} from "./detect";

const gigabyte = 1024 ** 3;

const device = (overrides: Partial<DeviceProfile> = {}): DeviceProfile => ({
  platform: "win32",
  arch: "x64",
  cpuCores: 8,
  cpuModel: "Test CPU",
  totalMemoryBytes: 16 * gigabyte,
  freeMemoryBytes: 8 * gigabyte,
  avx: "avx2",
  gpu: { status: "unknown" },
  ...overrides,
});

const model = (overrides: Partial<InstalledModel> = {}): InstalledModel => ({
  name: "qwen2.5:7b",
  sizeBytes: 4.7 * gigabyte,
  parameterSize: "7.6B",
  family: "qwen2",
  capabilities: ["completion"],
  ...overrides,
});

const names = (models: ReturnType<typeof rankModels>) => models.map((r) => r.model.name);

describe("rankModels", () => {
  it("prefers the largest model that still fits", () => {
    // 13B is the top of the comfortable band, so it beats 7B, which beats 3B.
    const ranked = rankModels(
      [
        model({ name: "llama3.2:3b", parameterSize: "3.2B", family: "llama", sizeBytes: 2 * gigabyte }),
        model({ name: "qwen2.5:7b" }),
        model({ name: "mixtral:8x7b", parameterSize: "46.7B", sizeBytes: 26 * gigabyte }),
        model({ name: "qwen2.5:13b", parameterSize: "13.0B", sizeBytes: 8 * gigabyte }),
      ],
      device({ freeMemoryBytes: 16 * gigabyte }),
    );

    expect(names(ranked).slice(0, 3)).toEqual([
      "qwen2.5:13b",
      "qwen2.5:7b",
      "llama3.2:3b",
    ]);
  });

  it("marks a model that will not fit unusable, and says why", () => {
    const [entry] = rankModels(
      [model({ name: "llama3.1:70b", parameterSize: "70.6B", sizeBytes: 40 * gigabyte })],
      device({ freeMemoryBytes: 8 * gigabyte }),
    );

    expect(entry.usable).toBe(false);
    expect(entry.reason).toMatch(/40\.0 GB/);
    expect(entry.reason).toMatch(/available after the OS reserve/);
  });

  it("keeps an already-loaded model usable when free RAM is low", () => {
    // The real 8 GB laptop case: Ollama has the model resident, so free RAM
    // is under 1 GB. Total RAM minus the OS reserve must still fit it.
    const [entry] = rankModels(
      [
        model({
          name: "llama3.2:latest",
          parameterSize: "3.2B",
          family: "llama",
          sizeBytes: 3.4 * gigabyte,
        }),
      ],
      device({
        totalMemoryBytes: 7.73 * gigabyte,
        freeMemoryBytes: 0.93 * gigabyte,
      }),
    );

    expect(entry.usable).toBe(true);
    expect(entry.reason).toMatch(/fits this device/);
  });

  it("never ranks a model that cannot complete text", () => {
    const ranked = rankModels(
      [
        model({ name: "nomic-embed-text", capabilities: ["embedding"] }),
        model({ name: "qwen2.5:7b" }),
      ],
      device(),
    );

    expect(names(ranked)[0]).toBe("qwen2.5:7b");
    expect(ranked.at(-1)).toMatchObject({
      model: { name: "nomic-embed-text" },
      usable: false,
    });
  });

  it("keeps a model whose capabilities the daemon did not report", () => {
    // An older Ollama has no api/show. Unknown must not read as "unsupported".
    const ranked = rankModels(
      [
        model({
          name: "mystery:latest",
          family: "",
          parameterSize: "",
          sizeBytes: 0,
          capabilities: [],
        }),
      ],
      device(),
    );

    expect(ranked[0].usable).toBe(true);
    expect(ranked[0].reason).toBe("size not reported");
  });

  it("reads a parameter count from the name when the daemon reports none", () => {
    const ranked = rankModels(
      [
        model({ name: "qwen2.5:7b", parameterSize: "", family: "" }),
        model({ name: "mistral:12b", parameterSize: "", family: "" }),
      ],
      device(),
    );

    expect(names(ranked)[0]).toBe("mistral:12b");
  });

  it("demotes a base model below an instruction-tuned one of the same size", () => {
    const ranked = rankModels(
      [
        model({ name: "llama3.1:8b-base", family: "llama", parameterSize: "8B" }),
        model({ name: "qwen2.5:8b", parameterSize: "8B" }),
      ],
      device(),
    );

    expect(names(ranked)[0]).toBe("qwen2.5:8b");
    expect(ranked.at(-1)?.reason).toMatch(/base model/);
  });

  it("penalises a model past the comfortable size band", () => {
    // Enough free memory to fit, so the size band is what decides it.
    const ranked = rankModels(
      [
        model({ name: "qwen2.5:32b", parameterSize: "32.5B", sizeBytes: 20 * gigabyte }),
        model({ name: "qwen2.5:7b" }),
      ],
      device({ freeMemoryBytes: 40 * gigabyte }),
    );

    expect(names(ranked)[0]).toBe("qwen2.5:7b");
    expect(ranked.at(-1)?.usable).toBe(true);
    expect(ranked.at(-1)?.reason).toMatch(/slow on CPU/);
  });

  it("orders by name when scores tie, so the pick is stable", () => {
    const ranked = rankModels(
      [model({ name: "zeta:7b" }), model({ name: "alpha:7b" })],
      device(),
    );

    expect(names(ranked)).toEqual(["alpha:7b", "zeta:7b"]);
  });

  it("does not mark anything unusable when the device reports no free memory", () => {
    // A device that cannot report memory must not exclude every model; the
    // size check simply has nothing to check against.
    const ranked = rankModels(
      [model({ name: "qwen2.5:32b", parameterSize: "32.5B", sizeBytes: 20 * gigabyte })],
      device({ freeMemoryBytes: 0 }),
    );

    expect(ranked[0].usable).toBe(true);
  });
});

describe("detectLocalStack", () => {
  const jsonFetch =
    (routes: Record<string, unknown>): typeof fetch =>
    async (input) => {
      const url = String(input);
      const key = Object.keys(routes).find((route) => url.endsWith(route));
      if (key === undefined) {
        // Anything else that answers is a listening service, which is all the
        // whisper probe asks for.
        return new Response("", { status: 200 });
      }
      return Response.json(routes[key]);
    };

  it("reports all three services and recommends an installed model", async () => {
    const report = await detectLocalStack({
      device: device(),
      fetcher: jsonFetch({
        "api/tags": { models: [{ name: "qwen2.5:7b", size: 4.7 * gigabyte }] },
        "api/show": {
          details: { family: "qwen2", parameter_size: "7.6B" },
          capabilities: ["completion"],
        },
        "/voices": [{ voice_id: "en_US-lessac-medium" }],
      }),
    });

    expect(report.services.map((s) => s.service)).toEqual(["ollama", "whisper", "piper"]);
    expect(report.recommendedModel).toBe("qwen2.5:7b");
    expect(report.ready).toBe(true);
    expect(report.models[0]).toMatchObject({
      family: "qwen2",
      parameterSize: "7.6B",
      capabilities: ["completion"],
    });
  });

  it("is not ready when speech recognition is down, even with a good model", async () => {
    const report = await detectLocalStack({
      device: device(),
      fetcher: async (input) => {
        const url = String(input);
        if (url.endsWith("api/tags")) {
          return Response.json({ models: [{ name: "qwen2.5:7b", size: 4.7 * gigabyte }] });
        }
        throw new TypeError("fetch failed");
      },
    });

    const whisper = report.services.find((s) => s.service === "whisper");
    expect(whisper?.reachable).toBe(false);
    expect(whisper?.detail).toMatch(/not answering on http:\/\/127\.0\.0\.1:8178/);
    expect(report.ready).toBe(false);
  });

  it("still reports Piper as running when it has no voice list", async () => {
    const report = await detectLocalStack({
      device: device(),
      fetcher: async (input) => {
        const url = String(input);
        if (url.endsWith("voices")) return new Response("not found", { status: 404 });
        if (url.endsWith("api/tags")) return Response.json({ models: [] });
        return new Response("", { status: 200 });
      },
    });

    const piper = report.services.find((s) => s.service === "piper");
    expect(piper?.reachable).toBe(true);
    expect(piper?.detail).toMatch(/no voice list/);
  });

  it("never offers an Ollama Cloud model", async () => {
    const report = await detectLocalStack({
      device: device(),
      fetcher: jsonFetch({
        "api/tags": {
          models: [
            { name: "gpt-oss:20b-cloud", remote_host: "https://ollama.com" },
            { name: "qwen2.5:7b" },
          ],
        },
      }),
    });

    expect(names(report.ranked)).not.toContain("gpt-oss:20b-cloud");
    expect(report.recommendedModel).toBe("qwen2.5:7b");
  });

  it("recommends nothing when Ollama is not answering", async () => {
    const report = await detectLocalStack({
      device: device(),
      fetcher: async () => {
        throw new TypeError("fetch failed");
      },
    });

    expect(report.recommendedModel).toBeNull();
    expect(report.ready).toBe(false);
    expect(report.services.every((s) => !s.reachable)).toBe(true);
  });

  it("refuses a non-loopback service URL rather than probing it", async () => {
    let called = false;
    await expect(
      detectLocalStack({
        device: device(),
        ollamaUrl: "https://api.openai.com/v1",
        fetcher: async () => {
          called = true;
          return new Response("", { status: 200 });
        },
      }),
    ).rejects.toThrow(/loopback/);

    expect(called).toBe(false);
  });
});

describe("suggestTier", () => {
  it("calls a 32 GB AVX2 machine with a GPU high", () => {
    expect(
      suggestTier(
        device({
          totalMemoryBytes: 32 * gigabyte,
          avx: "avx2",
          gpu: { status: "detected", device: "Test GPU" },
        }),
      ),
    ).toMatchObject({ id: "high", label: "High" });
  });

  it("calls 16 GB balanced and 8 GB lean", () => {
    expect(suggestTier(device())).toMatchObject({ id: "balanced" });
    expect(
      suggestTier(device({ totalMemoryBytes: 8 * gigabyte })),
    ).toMatchObject({ id: "lean" });
  });

  it("marks a machine below 4 cores or 8 GB unsupported", () => {
    expect(suggestTier(device({ cpuCores: 2 }))).toMatchObject({
      id: "unsupported",
    });
    expect(
      suggestTier(device({ totalMemoryBytes: 4 * gigabyte })),
    ).toMatchObject({ id: "unsupported" });
  });
});