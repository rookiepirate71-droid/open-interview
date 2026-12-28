import { describe, expect, it, vi } from "vitest";
import type { JudgeInput } from "../../engine/src/scoreInterview";
import {
  createOpenAiCompatBrain,
  createOpenAiCompatInterviewer,
} from "./openaiCompat";

const candidate = {
  role: "candidate" as const,
  content: "I worked on a project that cut checkout time.",
};

const replyContent = JSON.stringify({
  evidence: "project",
  reply: "What did you learn from that project?",
});

function completion(content = replyContent): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content } }] }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

describe("createOpenAiCompatInterviewer", () => {
  it("calls chat/completions, sends the key, and returns the grounded reply", async () => {
    const fetcher = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => completion(),
    );
    const interviewer = createOpenAiCompatInterviewer({
      baseUrl: "https://api.example.test/v1",
      apiKey: "test-key",
      model: "test-model",
      label: "Example",
      structuredOutput: "schema",
      fetcher,
      timeoutMs: 5_000,
    });

    await expect(
      interviewer.respond([candidate], {
        directive: {
          type: "ask",
          competencyId: "problem-solving",
          questionSeed: "Tell me about a project.",
        },
      }),
    ).resolves.toBe("What did you learn from that project?");

    const [url, init] = fetcher.mock.calls[0]!;
    expect(String(url)).toBe(
      "https://api.example.test/v1/chat/completions",
    );
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe("Bearer test-key");
    const payload = JSON.parse(String(init?.body)) as {
      model: string;
      response_format?: { type: string };
    };
    expect(payload.model).toBe("test-model");
    expect(payload.response_format?.type).toBe("json_schema");
  });

  it("redacts recognized identifiers in external system prompts", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => completion());
    const interviewer = createOpenAiCompatInterviewer({
      baseUrl: "https://api.example.test/v1", model: "test", structuredOutput: "schema", fetcher,
    });
    await interviewer.respond([candidate], {
      systemPrompt: "Use the job context. Contact ada@example.com or +1 555 010 9999.",
    });
    const payload = JSON.parse(String(fetcher.mock.calls[0]![1]?.body)) as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(payload.messages[0].content).toBe("Use the job context. Contact [email] or +[phone].");
  });

  it("preserves loopback system prompts unless the profile marks a cloud proxy", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => completion());
    const prompt = "Job contact ada@example.com";
    const options = { baseUrl: "http://127.0.0.1:4321/v1", model: "test", structuredOutput: "schema" as const, fetcher };
    await createOpenAiCompatInterviewer(options).respond([candidate], { systemPrompt: prompt });
    await createOpenAiCompatInterviewer({ ...options, redactSystemPrompt: true }).respond([candidate], { systemPrompt: prompt });
    const prompts = fetcher.mock.calls.map(([, init]) =>
      (JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> }).messages[0].content,
    );
    expect(prompts).toEqual([prompt, "Job contact [email]"]);
  });

  it("uses the Sarvam api-subscription-key header when requested", async () => {
    const fetcher = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => completion(),
    );
    const interviewer = createOpenAiCompatInterviewer({
      baseUrl: "https://api.sarvam.ai/v1",
      apiKey: "sarvam-key",
      apiKeyHeader: "api-subscription-key",
      model: "sarvam-30b",
      structuredOutput: "schema",
      fetcher,
      timeoutMs: 5_000,
    });

    await expect(interviewer.respond([candidate], {})).resolves.toBe(
      "What did you learn from that project?",
    );
    const [, init] = fetcher.mock.calls[0]!;
    const headers = new Headers(init?.headers);
    expect(headers.get("api-subscription-key")).toBe("sarvam-key");
    expect(headers.get("authorization")).toBeNull();
  });

  it("retries once without response_format when a provider rejects it", async () => {
    let calls = 0;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      const payload = JSON.parse(String(init?.body)) as {
        response_format?: unknown;
      };
      if (calls === 1) {
        return new Response("response_format is not supported", {
          status: 400,
        });
      }
      expect(payload.response_format).toBeUndefined();
      return completion();
    });
    const interviewer = createOpenAiCompatInterviewer({
      baseUrl: "https://api.example.test/v1",
      model: "test-model",
      structuredOutput: "schema",
      fetcher,
      timeoutMs: 5_000,
    });

    await expect(interviewer.respond([candidate], {})).resolves.toBe(
      "What did you learn from that project?",
    );
    expect(calls).toBe(2);
  });

  it("maps a rejected key to an unauthorized provider error", async () => {
    const interviewer = createOpenAiCompatInterviewer({
      baseUrl: "https://api.example.test/v1",
      apiKey: "bad",
      model: "test-model",
      structuredOutput: "none",
      fetcher: async () => new Response("unauthorized", { status: 401 }),
      timeoutMs: 5_000,
    });

    await expect(interviewer.respond([candidate], {})).rejects.toMatchObject({
      kind: "unauthorized",
    });
  });

  it("does not accept an ungrounded reply", async () => {
    const interviewer = createOpenAiCompatInterviewer({
      baseUrl: "https://api.example.test/v1",
      model: "test-model",
      structuredOutput: "none",
      fetcher: async () =>
        completion(
          JSON.stringify({
            evidence: "not in the answer",
            reply: "What did you learn from that project?",
          }),
        ),
      timeoutMs: 5_000,
    });

    await expect(interviewer.respond([candidate], {})).rejects.toThrow(
      /evidence was not found/,
    );
  });
});

describe("createOpenAiCompatBrain", () => {
  const judgeInput: JudgeInput = {
    competency: {
      id: "performance",
      name: "Performance",
      weight: 100,
      signals: ["measures", "optimizes"],
      questions: [],
      anchors: {
        "1": "No evidence",
        "2": "Limited",
        "3": "Adequate",
        "4": "Strong",
        "5": "Exceptional",
      },
    },
    answers: [
      {
        competencyId: "performance",
        question: "Tell me about a performance fix.",
        answer: "I cut checkout time by a third.",
      },
    ],
    role: "Backend engineer",
    level: "senior",
  };

  it("redacts system prompts for opening retries and scoring", async () => {
    let attempt = 0;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> };
      expect(body.messages[0].content).toBe("Job [email]; brief +[phone].");
      attempt += 1;
      if (attempt === 1) return new Response("schema unsupported", { status: 400 });
      if (attempt === 2) return completion(JSON.stringify({ greeting: "Welcome", question: "Introduce yourself and describe a project" }));
      return completion(JSON.stringify({ level: "4", evidence: ["cut checkout time"], rationale: "Strong: cut checkout time" }));
    });
    const brain = createOpenAiCompatBrain({ baseUrl: "https://api.example.test/v1", model: "test", structuredOutput: "schema", fetcher });
    const systemPrompt = "Job ada@example.com; brief +1 555 010 9999.";
    await brain.openingQuestion({ type: "ask", competencyId: "performance", questionSeed: "Describe your work." }, { systemPrompt });
    await brain.judge(judgeInput, { systemPrompt });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it.each(["opening", "scoring"] as const)("does not retry a timed-out %s request", async (stage) => {
    const keepAlive = setTimeout(() => {}, 100);
    const fetcher = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init!.signal!;
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
    );
    const brain = createOpenAiCompatBrain({
      baseUrl: "https://api.example.test/v1", model: "test", structuredOutput: "schema", fetcher, timeoutMs: 10,
    });
    const options = { systemPrompt: "Job ada@example.com" };
    try {
      const result = stage === "opening"
        ? brain.openingQuestion({ type: "ask", competencyId: "performance", questionSeed: "Describe your work." }, options)
        : brain.judge(judgeInput, options);
      await expect(result).rejects.toMatchObject({ name: "TimeoutError" });
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(String(fetcher.mock.calls[0]![1]?.body)).not.toContain("ada@example.com");
    } finally {
      clearTimeout(keepAlive);
    }
  });

  it("opens with the opening schema and the dynamic system prompt", async () => {
    const fetcher = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        completion(
          JSON.stringify({
            greeting: "Welcome",
            question:
              "To start, introduce yourself and tell me about a project you designed",
          }),
        ),
    );
    const brain = createOpenAiCompatBrain({
      baseUrl: "https://api.example.test/v1",
      model: "test-model",
      structuredOutput: "schema",
      fetcher,
      timeoutMs: 5_000,
    });

    await expect(
      brain.openingQuestion(
        {
          type: "ask",
          competencyId: "performance",
          questionSeed: "Tell me about a system.",
        },
        { systemPrompt: "CUSTOM OPENING PROMPT" },
      ),
    ).resolves.toBe(
      "Welcome. To start, introduce yourself and tell me about a project you designed?",
    );

    const [url, init] = fetcher.mock.calls[0]!;
    expect(String(url)).toBe("https://api.example.test/v1/chat/completions");
    const payload = JSON.parse(String(init?.body)) as {
      messages: Array<{ role: string; content: string }>;
      response_format?: { json_schema?: { name?: string } };
    };
    expect(payload.messages[0]).toEqual({
      role: "system",
      content: "CUSTOM OPENING PROMPT",
    });
    expect(payload.response_format?.json_schema?.name).toBe("opening_question");
  });

  it("scores with the verdict schema and validates the evidence", async () => {
    const fetcher = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        completion(
          JSON.stringify({
            level: "4",
            evidence: ["cut checkout time"],
            rationale: "Strong: cut checkout time",
          }),
        ),
    );
    const brain = createOpenAiCompatBrain({
      baseUrl: "https://api.example.test/v1",
      model: "test-model",
      structuredOutput: "schema",
      fetcher,
      timeoutMs: 5_000,
    });

    await expect(
      brain.judge(judgeInput, { systemPrompt: "CUSTOM SCORING PROMPT" }),
    ).resolves.toEqual({
      level: "4",
      evidence: ["cut checkout time"],
      rationale: "Strong: cut checkout time",
    });

    const [, init] = fetcher.mock.calls[0]!;
    const payload = JSON.parse(String(init?.body)) as {
      messages: Array<{ role: string; content: string }>;
      response_format?: { json_schema?: { name?: string } };
    };
    expect(payload.messages[0]).toEqual({
      role: "system",
      content: "CUSTOM SCORING PROMPT",
    });
    expect(payload.response_format?.json_schema?.name).toBe("verdict");
  });

  it("retries without response_format when the provider rejects the schema", async () => {
    let calls = 0;
    const fetcher = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        calls += 1;
        if (calls === 1) {
          return new Response("response_format is not supported", {
            status: 400,
          });
        }
        expect(
          (JSON.parse(String(init?.body)) as { response_format?: unknown })
            .response_format,
        ).toBeUndefined();
        return completion(
          JSON.stringify({
            greeting: "Welcome",
            question:
              "To start, introduce yourself and tell me about a project you built",
          }),
        );
      },
    );
    const brain = createOpenAiCompatBrain({
      baseUrl: "https://api.example.test/v1",
      model: "test-model",
      structuredOutput: "schema",
      fetcher,
      timeoutMs: 5_000,
    });

    await expect(
      brain.openingQuestion({
        type: "ask",
        competencyId: "performance",
        questionSeed: "Tell me about a system.",
      }),
    ).resolves.toBe(
      "Welcome. To start, introduce yourself and tell me about a project you built?",
    );
    expect(calls).toBe(2);
  });
});
