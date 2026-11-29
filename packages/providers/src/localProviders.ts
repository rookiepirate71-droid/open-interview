import type {
  AudioInput,
  ConversationMessage,
  VoiceTurnDependencies,
} from "../../engine/src/runVoiceTurn";
import type { QuestionDirective } from "../../engine/src/interviewFlow";
import {
  deliveryBlock,
  type DeliveryCue,
} from "../../engine/src/delivery";
import type { CompetencyVerdict } from "../../shared/src/report";
import {
  InvalidVerdictError,
  validateVerdict,
  type CompetencyJudge,
  type JudgeInput,
} from "../../engine/src/scoreInterview";
import type {
  ExtractionModel,
  ExtractionPrompt,
} from "../../rubrics/src/extractRubric";
import {
  localDefaults,
  requestOllamaChat,
} from "./ollamaChat";
import {
  createGroundedInterviewerReply,
  createGroundedOpeningQuestion,
  directiveBlock,
  fallbackOpeningQuestion,
  interviewerFormat,
  interviewerRetryHint,
  interviewerSystemPrompt,
  maxInterviewerAttempts,
  maxScoringAttempts,
  openingFormat,
  openingInstructions,
  questionSentences,
  recentHistory,
  scorerInstructions,
  scoringUserPrompt,
  stripFence,
  verdictFormat,
  type OllamaMessage,
} from "./localPrompts";
import {
  LocalProviderError,
  localBaseUrl,
  providerTimeouts,
  readJson,
  request,
  requireRecord,
  requireSuccess,
  withTimeout,
  type ProviderSignal,
} from "./localTransport";

export {
  localDefaults,
  listLocalOllamaModels,
  ollamaKeepAlive,
  unloadOllamaModel,
} from "./ollamaChat";
export {
  localBaseUrl,
  providerTimeouts,
  withTimeout,
} from "./localTransport";

type LocalProviderOptions = {
  model: string;
  whisperUrl?: string;
  ollamaUrl?: string;
  piperUrl?: string;
  fetcher?: typeof fetch;
};

type OllamaOptions = {
  model: string;
  ollamaUrl?: string;
  fetcher?: typeof fetch;
};

type TranscribeOptions = ProviderSignal & {
  /** Company and domain vocabulary, so speech recognition gets jargon right. */
  prompt?: string;
};

/** Speech output is played once and never stored, but it is held in memory. */
const maxSpeechBytes = 16 * 1024 * 1024;

export async function createLocalOpeningQuestion({
  model,
  ollamaUrl = localDefaults.ollamaUrl,
  fetcher = fetch,
  directive,
  signal,
  systemPrompt,
}: OllamaOptions & {
  directive: QuestionDirective;
  signal?: AbortSignal;
  systemPrompt?: string;
}): Promise<string> {
  if (!model.trim()) {
    throw new LocalProviderError("Choose an installed local Ollama model");
  }
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const content = await requestOllamaChat(
        model,
        localBaseUrl(ollamaUrl, "Ollama"),
        fetcher,
        [
          {
            role: "system",
            content: [
              systemPrompt ?? openingInstructions,
              ...(attempt > 1
                ? [
                    "Retry: the previous question missed a required half. The question must explicitly ask the candidate to introduce themselves AND ask for the project they are most proud of.",
                  ]
                : []),
            ].join("\n\n"),
          },
          {
            role: "user",
            content: [
              directiveBlock(directive),
              directive.questionSeed,
              "",
              "Begin the interview now.",
            ].join("\n"),
          },
        ],
        {
          temperature: 0.25,
          maxTokens: 160,
          seed: 42 + (attempt - 1),
          format: openingFormat,
          signal,
        },
      );
      return createGroundedOpeningQuestion(content);
    } catch (error) {
      if (
        signal?.aborted ||
        (error instanceof Error && error.name === "AbortError")
      ) {
        throw error;
      }
      lastError = error;
    }
  }
  // The canonical opener is still the required introduction + project prompt,
  // not a competency question. It keeps the interview startable when a small
  // local model will not follow the two-part instruction.
  console.warn(
    `opening fallback: ${lastError instanceof Error ? lastError.message : "Ollama did not answer"}`,
  );
  return `Hello. ${fallbackOpeningQuestion}?`;
}

export function createLocalScorer({
  model,
  ollamaUrl = localDefaults.ollamaUrl,
  fetcher = fetch,
  samples = 1,
  systemPrompt,
}: LocalProviderOptions & {
  samples?: number;
  systemPrompt?: string;
}): CompetencyJudge {
  if (!model.trim()) {
    throw new LocalProviderError("Choose an installed local Ollama model");
  }
  if (!Number.isInteger(samples) || samples < 1 || samples > 5) {
    throw new LocalProviderError("Scoring samples must be an integer from 1 to 5");
  }
  const baseUrl = localBaseUrl(ollamaUrl, "Ollama");
  const messages = (input: JudgeInput, retryNote?: string): OllamaMessage[] => [
    { role: "system", content: systemPrompt ?? scorerInstructions },
    ...(retryNote
      ? [
          {
            role: "user" as const,
            content: `Note on your previous reply: ${retryNote}`,
          },
        ]
      : []),
    { role: "user", content: scoringUserPrompt(input) },
  ];

  async function judgeOnce(
    input: JudgeInput,
    signal?: AbortSignal,
  ): Promise<CompetencyVerdict> {
    let retryNote: string | undefined;
    for (let attempt = 1; ; attempt += 1) {
      const content = await requestOllamaChat(
        model,
        baseUrl,
        fetcher,
        messages(input, retryNote),
        {
          signal,
          // Raised on the retry only: an identical prompt with identical
          // settings reproduces the identical bad output.
          temperature: retryNote ? 0.25 : 0.1,
          maxTokens: 240,
          seed: 42,
          format: verdictFormat,
        },
      );
      retryNote = undefined;

      let parsed: unknown;
      try {
        parsed = JSON.parse(stripFence(content));
      } catch {
        if (attempt >= maxScoringAttempts) {
          throw new LocalProviderError("Ollama returned an invalid score");
        }
        retryNote = "Your previous reply was not JSON. Reply with the JSON object only.";
        continue;
      }

      try {
        return validateVerdict(input, parsed);
      } catch (error) {
        if (attempt >= maxScoringAttempts) {
          throw error instanceof InvalidVerdictError
            ? new LocalProviderError(error.message)
            : error;
        }
        retryNote = `Your previous reply was rejected: ${
          error instanceof Error ? error.message : "it did not follow the format"
        }.`;
      }
    }
  }

  return {
    async judge(input, { signal }) {
      const verdicts: CompetencyVerdict[] = [];
      for (let index = 0; index < samples; index += 1) {
        verdicts.push(await judgeOnce(input, signal));
      }
      if (verdicts.length === 1) {
        return verdicts[0];
      }
      // Median of N: a single outlier cannot move a high-stakes score, and the
      // chosen verdict keeps its evidence and rationale rather than inventing
      // a synthetic average.
      const sorted = [...verdicts].sort(
        (left, right) => Number(left.level) - Number(right.level),
      );
      return sorted[Math.floor(sorted.length / 2)];
    },
  };
}

export function createLocalExtractionModel({
  model,
  ollamaUrl = localDefaults.ollamaUrl,
  fetcher = fetch,
}: LocalProviderOptions): ExtractionModel {
  if (!model.trim()) {
    throw new LocalProviderError("Choose an installed local Ollama model");
  }
  const baseUrl = localBaseUrl(ollamaUrl, "Ollama");

  return {
    async generate(
      prompt: ExtractionPrompt,
      { signal, onProgress }: ProviderSignal & { onProgress?: () => void },
    ) {
      let reportedGeneration = false;
      // Rubric extraction runs once and must be reproducible, so it asks for
      // the coldest possible sampling the provider allows.
      const content = await requestOllamaChat(
        model,
        baseUrl,
        fetcher,
        [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
        ],
        {
          signal,
          stream: true,
          onProgress: () => {
            if (reportedGeneration) return;
            reportedGeneration = true;
            onProgress?.();
          },
          temperature: 0,
          maxTokens: prompt.maxTokens,
          seed: 42,
          format: prompt.format,
        },
      );

      try {
        return JSON.parse(stripFence(content));
      } catch {
        throw new LocalProviderError(
          "Ollama returned a response that is not valid JSON",
        );
      }
    },
  };
}

export function createLocalProviders({
  model,
  whisperUrl = localDefaults.whisperUrl,
  ollamaUrl = localDefaults.ollamaUrl,
  piperUrl = localDefaults.piperUrl,
  fetcher = fetch,
}: LocalProviderOptions): VoiceTurnDependencies {
  if (!model.trim()) {
    throw new LocalProviderError("Choose an installed local Ollama model");
  }

  const whisperBaseUrl = localBaseUrl(whisperUrl, "Whisper");
  const ollamaBaseUrl = localBaseUrl(ollamaUrl, "Ollama");
  const piperBaseUrl = localBaseUrl(piperUrl, "Piper");

  return {
    speechToText: {
      async transcribe(audio: AudioInput, { signal, prompt }: TranscribeOptions) {
        const form = new FormData();
        const audioBytes = new Uint8Array(audio.data);
        form.append(
          "file",
          new Blob([audioBytes.buffer], { type: audio.contentType }),
          "candidate.wav",
        );
        form.append("response_format", "json");
        form.append("temperature", "0");
        // Hard audio is retried at a higher temperature instead of silently
        // degrading, and the repetition-loop and no-speech guards below are read
        // back rather than assumed.
        form.append("temperature_fallback_count", "2");
        form.append("no_speech_threshold", "0.6");
        form.append("logprob_threshold", "-1.0");
        form.append("compression_ratio_threshold", "2.4");
        if (prompt?.trim()) {
          form.append("initial_prompt", prompt.trim());
        }

        const response = await request(
          "Whisper",
          fetcher,
          new URL("inference", whisperBaseUrl),
          {
            method: "POST",
            body: form,
            signal: withTimeout(signal, providerTimeouts.transcription),
            redirect: "error",
          },
        );
        await requireSuccess(response, "Whisper");

        const body = await readJson(response, "Whisper");
        if (typeof body.text !== "string") {
          throw new LocalProviderError("Whisper returned no transcript");
        }
        // Whisper invents text for silence and loops on noise. Both are rejected
        // here so the interviewer model never receives an utterance that was
        // not spoken; a losing candidate is told, not scored on fiction.
        const noSpeech =
          body.no_speech === true ||
          (typeof body.no_speech_prob === "number" &&
            body.no_speech_prob > 0.6);
        const looping =
          typeof body.compression_ratio === "number" &&
          body.compression_ratio > 2.4;
        if (noSpeech || looping || !body.text.trim()) {
          throw new LocalProviderError(
            looping
              ? "Whisper repeated itself on that recording"
              : "No speech was recognized",
          );
        }
        return { text: body.text };
      },
    },
    interviewer: {
      async respond(
        messages: ConversationMessage[],
        { signal, directive, onFirstToken, systemPrompt, delivery }: ProviderSignal & {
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
          throw new LocalProviderError("The candidate answer is missing");
        }
        const previousQuestions = messages
          .filter((message) => message.role === "interviewer")
          .flatMap((message) => questionSentences(message.content));
        const baseInterviewerMessages: OllamaMessage[] = [
          { role: "system", content: systemPrompt ?? interviewerSystemPrompt() },
          {
            role: "user",
            content: [
              directiveBlock(directive),
              deliveryBlock(delivery),
              "The candidate's most recent answer is the last message below.",
            ].join("\n"),
          },
          ...recentHistory(messages).map((message): OllamaMessage => ({
            role: message.role === "interviewer" ? "assistant" : "user",
            content: message.content,
          })),
        ];
        let lastError: unknown;
        for (let attempt = 1; attempt <= maxInterviewerAttempts; attempt += 1) {
          const interviewerMessages =
            attempt === 1
              ? baseInterviewerMessages
              : baseInterviewerMessages.map((message, index) =>
                  index === 1
                    ? {
                        ...message,
                        content: `${message.content}\n\n${interviewerRetryHint(lastError)}`,
                      }
                    : message,
                );
          const response = await requestOllamaChat(
            model,
            ollamaBaseUrl,
            fetcher,
            interviewerMessages,
            {
              signal,
              temperature: 0.35,
              maxTokens: 160,
              seed: 42 + (attempt - 1),
              format: interviewerFormat,
              ...(onFirstToken
                ? { stream: true, onFirstToken }
                : {}),
            },
          );
          try {
            return createGroundedInterviewerReply(
              response,
              candidateAnswer,
              previousQuestions,
              "Ollama",
              { allowRepeatedQuestion: directive?.type === "clarify" },
            );
          } catch (error) {
            lastError = error;
            if (attempt >= maxInterviewerAttempts) {
              throw error;
            }
          }
        }
        throw lastError ?? new LocalProviderError("Ollama returned no reply");
      },
    },
    textToSpeech: {
      async synthesize(text: string, { signal }: ProviderSignal) {
        const response = await request(
          "Piper",
          fetcher,
          new URL("synthesize", piperBaseUrl),
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ text }),
            signal: withTimeout(signal, providerTimeouts.synthesis),
            redirect: "error",
          },
        );
        await requireSuccess(response, "Piper");

        const declared = Number(response.headers.get("content-length"));
        if (Number.isFinite(declared) && declared > maxSpeechBytes) {
          throw new LocalProviderError(
            "Piper returned more audio than this app will hold in memory",
          );
        }
        const audio = new Uint8Array(await response.arrayBuffer());
        if (audio.byteLength > maxSpeechBytes) {
          throw new LocalProviderError(
            "Piper returned more audio than this app will hold in memory",
          );
        }
        if (!audio.length) {
          throw new LocalProviderError("Piper returned empty audio");
        }
        return audio;
      },
    },
  };
}
