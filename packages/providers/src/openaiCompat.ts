import type {
  ConversationMessage,
  VoiceTurnDependencies,
} from "../../engine/src/runVoiceTurn";
import type { QuestionDirective } from "../../engine/src/interviewFlow";
import {
  deliveryBlock,
  type DeliveryCue,
} from "../../engine/src/delivery";
import type { JudgeInput } from "../../engine/src/scoreInterview";
import { validateVerdict } from "../../engine/src/verdict";
import type { CompetencyVerdict } from "../../shared/src/report";
import {
  ProviderError,
  type StructuredOutput,
} from "../../shared/src/providerChain";
import {
  createGroundedInterviewerReply,
  createGroundedOpeningQuestion,
  directiveBlock,
  interviewerFormat,
  interviewerSystemPrompt,
  openingFormat,
  openingInstructions,
  questionSentences,
  recentHistory,
  scorerInstructions,
  scoringUserPrompt,
  stripFence,
  verdictFormat,
} from "./localPrompts";
import { providerTimeouts, withTimeout } from "./localTransport";
import { redactForExternal } from "./roleRouter";

/**
 * One adapter for every provider that speaks the OpenAI chat-completions
 * protocol. That covers OpenAI/ChatGPT, OpenRouter, OpenCode's API, and any
 * Sarvam or self-hosted endpoint that exposes `/chat/completions`.
 *
 * The interview contract is the same as the local Ollama adapter: the model
 * returns `{ evidence, reply }`, the evidence must appear in the candidate's
 * answer, and the reply must contain exactly one new question. A provider that
 * cannot honour a JSON schema is retried once without `response_format`; the
 * prompt still asks for JSON and the same validator runs.
 */
export type OpenAiCompatOptions = {
  baseUrl: string;
  apiKey?: string;
  model: string;
  /** Shown in errors and route audit, e.g. "OpenRouter". */
  label?: string;
  /** Sarvam uses `api-subscription-key`; the OpenAI-compatible default is Bearer. */
  apiKeyHeader?: "authorization" | "api-subscription-key";
  structuredOutput: StructuredOutput;
  /** Redact recognized identifiers from system prompts, even on loopback proxies. */
  redactSystemPrompt?: boolean;
  fetcher?: typeof fetch;
  timeoutMs?: number;
};

type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

function chatBase(baseUrl: string): URL {
  // A base URL ending in /v1 must keep that segment. `new URL("chat/...",
  // "https://api.openai.com/v1")` would replace `v1`, so add the slash first.
  return new URL(baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
}

function endpointFor(baseUrl: string): URL {
  const base = chatBase(baseUrl);
  if (/\/chat\/completions\/?$/.test(base.pathname)) {
    return base;
  }
  return new URL("chat/completions", base);
}

type ResponseFormatSpec = {
  name: string;
  schema: Record<string, unknown>;
};

function responseFormat(
  kind: StructuredOutput,
  spec: ResponseFormatSpec,
): Record<string, unknown> | undefined {
  if (kind === "schema") {
    return {
      type: "json_schema",
      json_schema: {
        name: spec.name,
        strict: true,
        schema: spec.schema,
      },
    };
  }
  if (kind === "json_mode") {
    return { type: "json_object" };
  }
  return undefined;
}

function retryAfterSeconds(response: Response): number | undefined {
  const value = Number(response.headers.get("retry-after"));
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

async function requestError(
  response: Response,
  label: string,
): Promise<ProviderError> {
  const detail = (await response.text().catch(() => "")).slice(0, 240);
  if (response.status === 401 || response.status === 403) {
    return new ProviderError(
      "unauthorized",
      `${label} rejected the key (HTTP ${response.status}).`,
    );
  }
  if (response.status === 429) {
    return new ProviderError(
      "rate-limited",
      `${label} is rate limited (HTTP 429).`,
      retryAfterSeconds(response),
    );
  }
  if (response.status === 404) {
    return new ProviderError(
      "not-found",
      `${label} does not have that model (HTTP 404).`,
    );
  }
  if (response.status >= 500) {
    return new ProviderError(
      "server-error",
      `${label} answered HTTP ${response.status}.`,
    );
  }
  return new ProviderError(
    "invalid-output",
    `${label} rejected the request (HTTP ${response.status})${detail ? `: ${detail}` : "."}`,
  );
}

type RequestSettings = {
  maxTokens: number;
  temperature: number;
};

function createClient(options: OpenAiCompatOptions) {
  const label = options.label?.trim() || "The provider";
  const endpoint = endpointFor(options.baseUrl);
  const loopback = ["127.0.0.1", "localhost", "[::1]", "::1"].includes(endpoint.hostname);
  // A non-loopback endpoint is external even if its profile was mislabeled.
  const redactSystemPrompt = options.redactSystemPrompt === true || !loopback;
  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = options.timeoutMs ?? providerTimeouts.chat;

  async function request(
    messages: ChatMessage[],
    spec: ResponseFormatSpec,
    settings: RequestSettings,
    signal: AbortSignal | undefined,
    withFormat: boolean,
  ): Promise<string> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (options.apiKey) {
      headers[options.apiKeyHeader ?? "authorization"] =
        options.apiKeyHeader === "api-subscription-key"
          ? options.apiKey
          : `Bearer ${options.apiKey}`;
    }
    const format = withFormat
      ? responseFormat(options.structuredOutput, spec)
      : undefined;
    const requestSignal = withTimeout(signal, timeoutMs);
    requestSignal.throwIfAborted();
    const response = await fetcher(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: options.model,
        messages: redactSystemPrompt
          ? messages.map((message) => message.role === "system"
              ? { ...message, content: redactForExternal(message.content) }
              : message)
          : messages,
        temperature: settings.temperature,
        max_tokens: settings.maxTokens,
        ...(format ? { response_format: format } : {}),
      }),
      signal: requestSignal,
      redirect: "error",
    });
    if (!response.ok) {
      const error = await requestError(response, label);
      requestSignal.throwIfAborted();
      throw error;
    }
    const body: unknown = await response.json().catch(() => undefined);
    requestSignal.throwIfAborted();
    const content =
      typeof body === "object" && body !== null && "choices" in body
        ? (body as { choices?: Array<{ message?: { content?: unknown } }> })
            .choices?.[0]?.message?.content
        : undefined;
    if (typeof content !== "string" || !content.trim()) {
      throw new ProviderError(
        "invalid-output",
        `${label} returned no content.`,
      );
    }
    return content;
  }

  return { label, request };
}

const interviewerSpec: ResponseFormatSpec = {
  name: "interviewer_reply",
  schema: interviewerFormat,
};
const openingSpec: ResponseFormatSpec = {
  name: "opening_question",
  schema: openingFormat,
};
const verdictSpec: ResponseFormatSpec = {
  name: "verdict",
  schema: verdictFormat,
};

export function createOpenAiCompatInterviewer(
  options: OpenAiCompatOptions,
): VoiceTurnDependencies["interviewer"] {
  const client = createClient(options);

  return {
    async respond(
      messages: ConversationMessage[],
      {
        signal,
        directive,
        onFirstToken,
        systemPrompt,
        delivery,
      }: {
        signal?: AbortSignal;
        directive?: QuestionDirective;
        delivery?: DeliveryCue;
        onFirstToken?: () => void;
        systemPrompt?: string;
      },
    ) {
      const candidateAnswer = [...messages]
        .reverse()
        .find((message) => message.role === "candidate")?.content;
      if (!candidateAnswer) {
        throw new ProviderError(
          "invalid-output",
          "The candidate answer is missing.",
        );
      }
      const previousQuestions = messages
        .filter((message) => message.role === "interviewer")
        .flatMap((message) => questionSentences(message.content));
      const chat: ChatMessage[] = [
        {
          role: "system",
          content: systemPrompt ?? interviewerSystemPrompt(),
        },
        {
          role: "user",
          content: [
            directiveBlock(directive),
            deliveryBlock(delivery),
            "The candidate's most recent answer is the last message below.",
          ].join("\n"),
        },
        ...recentHistory(messages).map((message): ChatMessage => ({
          role: message.role === "interviewer" ? "assistant" : "user",
          content: message.content,
        })),
      ];

      const settings: RequestSettings = { maxTokens: 160, temperature: 0.35 };
      let content: string;
      try {
        content = await client.request(chat, interviewerSpec, settings, signal, true);
      } catch (error) {
        // Some OpenAI-compatible servers do not implement response_format.
        // The prompt still asks for the same JSON, so retry once without it.
        if (error instanceof ProviderError && error.kind === "invalid-output") {
          content = await client.request(chat, interviewerSpec, settings, signal, false);
        } else {
          throw error;
        }
      }
      onFirstToken?.();
      try {
        return createGroundedInterviewerReply(
          content,
          candidateAnswer,
          previousQuestions,
          client.label,
          { allowRepeatedQuestion: directive?.type === "clarify" },
        );
      } catch (error) {
        throw new ProviderError(
          "invalid-output",
          error instanceof Error
            ? error.message
            : `${client.label} returned an invalid interviewer reply.`,
        );
      }
    },
  };
}

export type OpenAiCompatBrain = {
  openingQuestion(
    directive: QuestionDirective,
    options?: { signal?: AbortSignal; systemPrompt?: string },
  ): Promise<string>;
  judge(
    input: JudgeInput,
    options?: { signal?: AbortSignal; systemPrompt?: string },
  ): Promise<CompetencyVerdict>;
};

/**
 * The cloud "brain" for the stages that are not the mid-interview reply:
 * the opening question and the per-competency score. It shares the request
 * shape and auth with the interviewer adapter, but uses its own schema.
 */
export function createOpenAiCompatBrain(
  options: OpenAiCompatOptions,
): OpenAiCompatBrain {
  const client = createClient(options);

  async function openingQuestion(
    directive: QuestionDirective,
    { signal, systemPrompt }: { signal?: AbortSignal; systemPrompt?: string } = {},
  ): Promise<string> {
    const messages: ChatMessage[] = [
      { role: "system", content: systemPrompt ?? openingInstructions },
      {
        role: "user",
        content: [
          directiveBlock(directive),
          directive.questionSeed,
          "",
          "Begin the interview now.",
        ].join("\n"),
      },
    ];
    const settings: RequestSettings = { maxTokens: 160, temperature: 0.25 };
    let lastError: unknown;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const content = await client.request(
          messages,
          openingSpec,
          settings,
          signal,
          attempt === 1,
        );
        return createGroundedOpeningQuestion(content, client.label);
      } catch (error) {
        if (signal?.aborted || (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError"))) {
          throw error;
        }
        lastError = error;
        if (
          attempt === 2 ||
          (error instanceof ProviderError && error.kind !== "invalid-output")
        ) {
          break;
        }
      }
    }
    throw new ProviderError(
      "invalid-output",
      lastError instanceof Error
        ? lastError.message
        : `${client.label} returned an invalid opening question.`,
    );
  }

  async function judge(
    input: JudgeInput,
    { signal, systemPrompt }: { signal?: AbortSignal; systemPrompt?: string } = {},
  ): Promise<CompetencyVerdict> {
    const messages: ChatMessage[] = [
      { role: "system", content: systemPrompt ?? scorerInstructions },
      { role: "user", content: scoringUserPrompt(input) },
    ];
    let lastError: unknown;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const content = await client.request(
          messages,
          verdictSpec,
          { maxTokens: 240, temperature: attempt === 1 ? 0.1 : 0.25 },
          signal,
          attempt === 1,
        );
        let parsed: unknown;
        try {
          parsed = JSON.parse(stripFence(content));
        } catch {
          throw new ProviderError(
            "invalid-output",
            `${client.label} returned an invalid score.`,
          );
        }
        return validateVerdict(input, parsed);
      } catch (error) {
        if (signal?.aborted || (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError"))) {
          throw error;
        }
        lastError = error;
        if (
          attempt === 2 ||
          (error instanceof ProviderError && error.kind !== "invalid-output")
        ) {
          break;
        }
      }
    }
    throw new ProviderError(
      "invalid-output",
      lastError instanceof Error
        ? lastError.message
        : `${client.label} returned an invalid score.`,
    );
  }

  return { openingQuestion, judge };
}
