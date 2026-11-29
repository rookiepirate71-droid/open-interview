import { describe, expect, it } from "vitest";
import type { ProviderProfile } from "../../../packages/shared/src/providerChain";
import { probeProvider, providerTestTimeoutMs } from "./providerProbe";

function profile(overrides: Partial<ProviderProfile> = {}): ProviderProfile {
  return {
    id: "groq-main",
    family: "openai-compat",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    capabilities: { llm: true, structuredOutput: "schema", streaming: true },
    models: { interviewer: "llama-3.3-70b", evaluator: "llama-3.3-70b" },
    dataLeavesDevice: true,
    ...overrides,
  } as ProviderProfile;
}

function okResponse(status = 200): Response {
  return new Response("{}", { status });
}

describe("probeProvider", () => {
  it("reports a reachable provider and its round trip", async () => {
    let clock = 1_000;
    const result = await probeProvider(profile(), undefined, {
      fetcher: async () => okResponse(),
      now: () => (clock += 25),
    });

    expect(result.reachable).toBe(true);
    expect(result.latencyMs).toBe(25);
    expect(result.message).toContain("25 ms");
  });

  it("always passes a deadline, so a wedged provider cannot hang the Test button", async () => {
    let seen: AbortSignal | undefined;
    await probeProvider(profile(), undefined, {
      fetcher: async (_url, init) => {
        seen = init?.signal as AbortSignal | undefined;
        return okResponse();
      },
    });

    expect(seen).toBeInstanceOf(AbortSignal);
  });

  it("names a timeout rather than reporting a bare abort", async () => {
    const result = await probeProvider(profile(), undefined, {
      timeoutMs: 15_000,
      fetcher: async () => {
        throw new DOMException(
          "The operation was aborted due to timeout",
          "TimeoutError",
        );
      },
    });

    expect(result.reachable).toBe(false);
    expect(result.message).toBe("The provider did not answer within 15 s.");
  });

  it("distinguishes a rejected key from any other bad status", async () => {
    const rejected = await probeProvider(profile(), "bad-key", {
      fetcher: async () => okResponse(401),
    });
    const other = await probeProvider(profile(), "bad-key", {
      fetcher: async () => okResponse(503),
    });

    expect(rejected.message).toBe("The key was rejected. Check it and try again.");
    expect(other.message).toBe("The provider answered HTTP 503.");
  });

  it("reports a transport failure instead of throwing at the IPC boundary", async () => {
    const result = await probeProvider(profile(), undefined, {
      fetcher: async () => {
        throw new Error("ECONNREFUSED");
      },
    });

    expect(result.reachable).toBe(false);
    expect(result.message).toBe("Could not reach the provider: ECONNREFUSED");
  });

  it("sends the key as a bearer token, and sends none when there is no key", async () => {
    const headers: Array<Record<string, string>> = [];
    const capture = async (_url: unknown, init: RequestInit) => {
      headers.push(init.headers as Record<string, string>);
      return okResponse();
    };

    await probeProvider(profile(), "secret-key", { fetcher: capture as never });
    await probeProvider(profile(), undefined, { fetcher: capture as never });

    expect(headers[0]?.authorization).toBe("Bearer secret-key");
    expect(headers[1]?.authorization).toBeUndefined();
  });

  it("probes the Ollama model-list path for a local family", async () => {
    let requested = "";
    await probeProvider(
      profile({ family: "ollama", baseUrl: "http://127.0.0.1:11434" }),
      undefined,
      {
        fetcher: async (url) => {
          requested = String(url);
          return okResponse();
        },
      },
    );

    expect(requested).toBe("http://127.0.0.1:11434/api/tags");
  });

  it("keeps the last path segment of a base URL that has no trailing slash", async () => {
    let requested = "";
    await probeProvider(
      profile({ baseUrl: "https://api.groq.com/openai/v1" }),
      undefined,
      {
        fetcher: async (url) => {
          requested = String(url);
          return okResponse();
        },
      },
    );

    expect(requested).toBe("https://api.groq.com/openai/v1/models");
  });

  it("defaults to the same budget the model-list probe uses", () => {
    expect(providerTestTimeoutMs).toBe(15_000);
  });

  it("keeps the router health check to one GET instead of the two auth probes", async () => {
    const requests: Array<{ url: string; method: string }> = [];
    const result = await probeProvider(
      profile({ family: "speech", baseUrl: "https://api.vachana.ai" }),
      "secret-key",
      {
        mode: "reachability",
        fetcher: (async (input: URL | string, init?: RequestInit) => {
          requests.push({ url: String(input), method: String(init?.method) });
          return new Response("", { status: 405 });
        }) as typeof fetch,
      },
    );

    expect(result.reachable).toBe(true);
    expect(requests).toEqual([
      { url: "https://api.vachana.ai/stt/v3", method: "GET" },
    ]);
  });

  it("authenticates the speech probe with the Gnani key header", async () => {
    const requests: { url: string; headers: Record<string, string> }[] = [];
    const fetcher = (async (input: URL | string, init?: RequestInit) => {
      requests.push({
        url: String(input),
        headers: init?.headers as Record<string, string>,
      });
      return new Response("", { status: 405 });
    }) as unknown as typeof fetch;

    const result = await probeProvider(
      profile({ family: "speech", baseUrl: "https://api.vachana.ai" }),
      "secret-key",
      { fetcher },
    );

    expect(result.reachable).toBe(true);
    expect(requests[0]?.url).toBe("https://api.vachana.ai/stt/v3");
    expect(requests[0]?.headers["x-api-key-id"]).toBe("secret-key");
    expect(requests[0]?.headers.authorization).toBeUndefined();
  });

  it("uses api-subscription-key for Sarvam's OpenAI-compatible probe", async () => {
    let headers: Record<string, string> = {};
    await probeProvider(
      profile({
        family: "openai-compat",
        baseUrl: "https://api.sarvam.ai/v1",
        label: "Sarvam chat",
      }),
      "sarvam-key",
      {
        fetcher: async (_url, init) => {
          headers = init?.headers as Record<string, string>;
          return okResponse(405);
        },
      },
    );

    expect(headers["api-subscription-key"]).toBe("sarvam-key");
    expect(headers.authorization).toBeUndefined();
  });

  it("confirms Gnani's speech and voice scopes with two cheap, non-inference requests", async () => {
    const requests: Array<{ url: string; body: unknown }> = [];
    const result = await probeProvider(
      profile({ family: "speech", baseUrl: "https://api.vachana.ai" }),
      "secret-key",
      {
        fetcher: (async (input: URL | string, init?: RequestInit) => {
          requests.push({ url: String(input), body: init?.body });
          return Response.json({ detail: "missing fields" }, { status: 422 });
        }) as typeof fetch,
      },
    );

    expect(result.reachable).toBe(true);
    expect(result.authenticated).toBe(true);
    expect(result.roles).toEqual({ stt: true, tts: true });
    expect(result.message).toContain("Prisma and Timbre");
    expect(requests.map((entry) => entry.url)).toEqual([
      "https://api.vachana.ai/stt/v3",
      "https://api.vachana.ai/api/v1/tts/inference",
    ]);
    const form = requests[0]?.body as FormData;
    expect(form.get("audio_file")).toBeNull();
    expect(JSON.parse(String(requests[1]?.body)).text).toBe("");
  });

  it("reports a rejected Gnani key instead of calling the host reachable", async () => {
    const result = await probeProvider(
      profile({ family: "speech", baseUrl: "https://api.vachana.ai" }),
      "bad-key",
      {
        fetcher: (async () =>
          Response.json(
            { detail: { error_code: "INVALID_API_KEY" } },
            { status: 401 },
          )) as typeof fetch,
      },
    );

    expect(result.reachable).toBe(true);
    expect(result.authenticated).toBe(false);
    expect(result.message).toBe("The key was rejected by Gnani.");
  });

  it("reports which Gnani role is missing from the key's scope", async () => {
    let call = 0;
    const result = await probeProvider(
      profile({ family: "speech", baseUrl: "https://api.vachana.ai" }),
      "scoped-key",
      {
        fetcher: (async () => {
          call += 1;
          return call === 1
            ? Response.json({ detail: "missing fields" }, { status: 422 })
            : Response.json(
                { detail: { error_code: "SCOPE_NOT_ALLOWED" } },
                { status: 403 },
              );
        }) as typeof fetch,
      },
    );

    expect(result.authenticated).toBe(true);
    expect(result.roles).toEqual({ stt: true, tts: false });
    expect(result.message).toContain("Prisma available");
    expect(result.message).toContain("Timbre is not in this key's scope");
  });

  it("loads model ids from an OpenAI-compatible model list", async () => {
    const result = await probeProvider(profile(), "good-key", {
      fetcher: (async () =>
        Response.json({
          data: [{ id: "z-model" }, { id: "a-model" }, { id: "a-model" }],
        })) as typeof fetch,
    });

    expect(result.authenticated).toBe(true);
    expect(result.models).toEqual(["a-model", "z-model"]);
    expect(result.message).toContain("2 models available");
    expect(result.suggestedModel).toBeUndefined();
  });

  it("suggests the only model when the provider returns one", async () => {
    const result = await probeProvider(profile(), "good-key", {
      fetcher: (async () => Response.json({ data: [{ id: "only-model" }] })) as typeof fetch,
    });

    expect(result.suggestedModel).toBe("only-model");
  });

  it("treats a gateway without a model list as reachable", async () => {
    for (const status of [404, 405]) {
      const result = await probeProvider(profile(), "secret-key", {
        fetcher: (async () => new Response("", { status })) as typeof fetch,
        now: () => 0,
      });

      expect(result.reachable).toBe(true);
    }
  });

  it("still reports a missing endpoint for the other families", async () => {
    const result = await probeProvider(
      profile({ family: "anthropic", baseUrl: "https://api.anthropic.com" }),
      "secret-key",
      {
        fetcher: (async () => new Response("", { status: 404 })) as typeof fetch,
        now: () => 0,
      },
    );

    expect(result.reachable).toBe(false);
    expect(result.message).toBe("The provider answered HTTP 404.");
  });
});