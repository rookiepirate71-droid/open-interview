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
