import type { QuestionDirective } from "./interviewFlow";
import { analyzeDelivery, type DeliveryCue } from "./delivery";

export type AudioInput = {
  data: Uint8Array;
  contentType: string;
  sampleRateHz: number;
  channels: number;
};

import {
  classifyCandidateText,
  guardrailReplyFor,
  screenInterviewerReply,
  selfHarmReply,
} from "./guardrails";

export type ConversationMessage = {
  role: "interviewer" | "candidate";
  content: string;
};

type ProviderOptions = {
  signal?: AbortSignal;
  /** Optional vocabulary hint passed to speech recognition. */
  prompt?: string;
  /** Per-interview system prompt built from the approved rubric. */
  systemPrompt?: string;
  /** Called once when a streamed reply's first token arrives, for TTFT. */
  onFirstToken?: () => void;
};

export type VoiceTurnDependencies = {
  speechToText: {
    transcribe(
      audio: AudioInput,
      options: ProviderOptions,
    ): Promise<{ text: string; confidence?: number }>;
  };
  interviewer: {
    respond(
      messages: ConversationMessage[],
      options: ProviderOptions & {
        directive?: QuestionDirective;
        delivery?: DeliveryCue;
      },
    ): Promise<string>;
  };
  textToSpeech: {
    synthesize(text: string, options: ProviderOptions): Promise<Uint8Array>;
  };
};

type RunVoiceTurnInput = {
  audio: AudioInput;
  history: ConversationMessage[];
  dependencies: VoiceTurnDependencies;
  signal?: AbortSignal;
  systemPrompt?: string;
};

type VoiceTurnResult = {
  transcript: string;
  reply: string;
  audio: Uint8Array;
};

export class VoiceTurnError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VoiceTurnError";
  }
}

export async function runVoiceTurn({
  audio,
  history,
  dependencies,
  signal,
  systemPrompt,
}: RunVoiceTurnInput): Promise<VoiceTurnResult> {
  const transcription = await dependencies.speechToText.transcribe(audio, {
    signal,
  });
  if (!transcription.text.trim()) {
    throw new VoiceTurnError("No speech was recognized");
  }

  return respondToCandidate({
    transcript: transcription.text,
    history,
    dependencies,
    signal,
    systemPrompt,
    delivery: analyzeDelivery(transcription.text, audio),
  });
}

export async function respondToCandidate({
  transcript: rawTranscript,
  history,
  dependencies,
  signal,
  directive,
  systemPrompt,
  delivery,
}: {
  transcript: string;
  history: ConversationMessage[];
  dependencies: VoiceTurnDependencies;
  signal?: AbortSignal;
  directive?: QuestionDirective;
  systemPrompt?: string;
  delivery?: DeliveryCue;
}): Promise<VoiceTurnResult> {
  const transcript = rawTranscript.trim();
  if (!transcript) {
    throw new VoiceTurnError("No speech was recognized");
  }
  const cue = delivery ?? analyzeDelivery(transcript);

  // A self-harm mention pauses the interview before the model is called. Abuse,
  // off-topic requests, and prompt injection are redirected for the same
  // reason: the model never receives text that is trying to steer it.
  const finding = classifyCandidateText(transcript);
  if (finding) {
    const reply =
      finding.kind === "self-harm"
        ? selfHarmReply
        : guardrailReplyFor(finding.kind);
    const audio = await dependencies.textToSpeech.synthesize(reply, {
      signal,
    });
    return { transcript, reply, audio };
  }

  let reply = (
    await dependencies.interviewer.respond(
      [...history, { role: "candidate", content: transcript }],
      { signal, directive, systemPrompt, delivery: cue },
    )
  ).trim();

  if (!reply) {
    throw new VoiceTurnError("The interviewer returned an empty reply");
  }

  // The rubric is bias-screened, but the model can still phrase a follow-up
  // that asks about a protected attribute, encourages self-harm, or abuses the
  // candidate. Replace it before it is spoken.
  const outputFinding = screenInterviewerReply(reply);
  if (outputFinding) {
    reply = guardrailReplyFor(outputFinding.kind);
  }

  const speechAudio = await dependencies.textToSpeech.synthesize(reply, {
    signal,
  });

  return { transcript, reply, audio: speechAudio };
}
