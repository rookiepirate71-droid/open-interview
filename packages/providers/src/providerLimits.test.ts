import { describe, expect, it } from "vitest";
import type { ProviderProfile } from "../../shared/src/providerChain";
import { gnaniProfile } from "./gnani";
import {
  providerRateLimits,
  rateLimitFor,
  routeLimitsFor,
  type ProviderRateLimit,
} from "./providerLimits";

function compat(baseUrl: string, model = "test-model"): ProviderProfile {
  return {
    ...gnaniProfile(),
    family: "openai-compat",
    label: "Test provider",
    baseUrl,
    capabilities: { llm: true, structuredOutput: "schema", streaming: true },
    models: { interviewer: model, evaluator: model },
    dataLeavesDevice: true,
  };
}

describe("provider rate limits", () => {
  it("records a source and a check date for every provider", () => {
    for (const limit of Object.values(providerRateLimits) as ProviderRateLimit[]) {
      expect(limit.source, limit.id).not.toBe("");
      expect(limit.checkedOn, limit.id).toBe("2026-11-07");
      expect(limit.requestsPerMinute, limit.id).toBeGreaterThan(0);
    }
  });

  it("stays under the published per-minute and daily limits", () => {
    for (const limit of Object.values(providerRateLimits) as ProviderRateLimit[]) {
      if (limit.publishedPerMinute !== undefined) {
        expect(limit.requestsPerMinute, limit.id).toBeLessThanOrEqual(
          limit.publishedPerMinute * 0.8,
        );
      }
      if (limit.publishedPerDay !== undefined) {
        expect(limit.requestsPerDay, limit.id).toBeLessThanOrEqual(
          limit.publishedPerDay * 0.9,
        );
      }
    }
  });

  it("maps Gnani speech and Sarvam speech to their published limits", () => {
    expect(rateLimitFor(gnaniProfile(), "stt").id).toBe("gnani");
    expect(rateLimitFor(gnaniProfile(), "tts").id).toBe("gnani");

    const sarvam: ProviderProfile = {
      ...gnaniProfile(),
      family: "sarvam",
      label: "Sarvam",
      baseUrl: "https://api.sarvam.ai",
      capabilities: { stt: true, tts: true, structuredOutput: "none", streaming: false },
    };
    expect(rateLimitFor(sarvam, "stt").id).toBe("sarvam-stt");
    expect(rateLimitFor(sarvam, "tts").id).toBe("sarvam-tts");
    expect(rateLimitFor(compat("https://api.sarvam.ai/v1"), "llm").id).toBe("sarvam-chat");
  });

  it("uses the free-model limits only for OpenRouter :free models", () => {
    const openrouter = compat("https://openrouter.ai/api/v1", "meta/llama:free");
    expect(rateLimitFor(openrouter, "llm", "meta/llama:free").id).toBe("openrouter-free");
    expect(rateLimitFor(openrouter, "llm", "meta/llama").id).toBe("openrouter-paid");
    expect(routeLimitsFor(openrouter, "llm", "meta/llama:free")).toEqual({
      requestsPerMinute: 16,
      requestsPerDay: 45,
    });
  });

  it("maps the named gateways and falls back to a conservative default", () => {
    expect(rateLimitFor(compat("https://api.openai.com/v1"), "llm").id).toBe("openai");
    expect(rateLimitFor(compat("https://opencode.ai/zen/v1"), "llm").id).toBe("opencode");
    expect(rateLimitFor(compat("https://example.test/v1"), "llm").id).toBe(
      "openai-compatible",
    );
  });
});
