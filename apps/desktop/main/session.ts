import { randomUUID } from "node:crypto";
import type {
  AnswerRecord,
  InterviewReport,
} from "../../../packages/shared/src/report";
import type { Rubric } from "../../../packages/shared/src/rubric";
import type { SpokenReply, InterviewBrain, AnswerMode } from "../../../packages/shared/src/desktopApi";
import type { CompetencyJudge } from "../../../packages/engine/src/scoreInterview";
import { scoreInterview } from "../../../packages/engine/src/scoreInterview";
import {
  applyDirective,
  createFlowState,
  declineEnd,
  directiveCompetencyId,
  nextDirective,
  openingDirective,
  competencyOpeningDirective,
  skipCurrentCompetency,
  type FlowState,
  type QuestionDirective,
} from "../../../packages/engine/src/interviewFlow";
import { classifyCandidateIntent } from "../../../packages/engine/src/candidateIntent";
import {
  detectEndInterviewRequest,
  interpretEndConfirmation,
} from "../../../packages/engine/src/interviewExit";
import {
  respondToCandidate,
  VoiceTurnError,
  type ConversationMessage,
  type VoiceTurnDependencies,
} from "../../../packages/engine/src/runVoiceTurn";
import {
  analyzeDelivery,
  type DeliveryCue,
} from "../../../packages/engine/src/delivery";
import { validateAudio } from "./audioValidation";
import type { SessionRecord, SessionRouteAudit } from "../../../packages/shared/src/persistence";
import type { ClientSessionMetrics } from "../../../packages/shared/src/sessionMetrics";

const endConfirmationPrompt =
  "Are you sure you want to end the interview now? Say yes to end it, or no to continue.";
const unclearConfirmationPrompt =
  "I didn't catch that. Please say yes to end the interview, or no to continue.";
const endMessage =
  "Understood. The interview is ending now. Thank you for sharing your experience.";
const scoringUnavailableMessage =
  "I was not able to score the interview because the local model did not respond.";

/**
 * One turn of conversation is held in memory and resent on every following
 * turn, so a single answer is bounded rather than allowed to grow unbounded.
 */
const maxTypedAnswerCharacters = 8_000;
/** Upper bound on a single recognized transcript, so a runaway Whisper output
 * cannot flood the conversation or the persisted session. */
const maxTranscriptCharacters = 4_000;

export type SessionEvent = {
  stage: "turn" | "scoring" | "session" | "transcription" | "synthesis";
  detail?: string;
  durationMs?: number;
};

export type SessionDependencies = {
  resolveRubric(
    versionId?: string,
  ): Promise<{ rubric: Rubric; versionId: string; sourceText?: string }>;
  /** Throws unless the selected brain is ready (installed local model or wired provider). */
  assertBrainReady(brain: InterviewBrain): Promise<void>;
  providersFor(brain: InterviewBrain): VoiceTurnDependencies;
  judgeFor(brain: InterviewBrain, systemPrompt?: string): CompetencyJudge;
  openingQuestion(
    brain: InterviewBrain,
    directive: QuestionDirective,
    signal?: AbortSignal,
    systemPrompt?: string,
  ): Promise<string>;
  /** Per-interview system prompt for spoken replies, built from the rubric. */
  systemPromptFor?(
    rubric: Rubric,
    sourceText?: string,
    candidateBrief?: string,
  ): string;
  /** Opening-question prompt. Falls back to `systemPromptFor` when omitted. */
  openingSystemPromptFor?(
    rubric: Rubric,
    sourceText?: string,
    candidateBrief?: string,
  ): string;
  /** Scoring prompt. Falls back to `systemPromptFor` when omitted. */
  scoringSystemPromptFor?(
    rubric: Rubric,
    sourceText?: string,
    candidateBrief?: string,
  ): string;
  /** A readable name for the stored session and report. */
  brainLabel?(brain: InterviewBrain): string;
  /**
   * Test/benchmark only. Production omits it and starts with the candidate
   * introduction; the competency-first mode keeps older harnesses on a scored
   * turn without changing the product flow.
   */
  openingMode?: "introduction" | "competency";
  speechPrompt?(): string | undefined;
  /** Persist the completed session (report + transcript). Optional; when omitted
   * no completed interview is saved to disk. */
  saveCompleted?(record: SessionRecord): Promise<void>;
  /** Which provider and model handled each stage, for the stored record. */
  routeAudit?(brain: InterviewBrain): SessionRouteAudit[];
  /** Release the brain. A local model unloads; a cloud provider is a no-op. */
  unloadBrain?(brain: InterviewBrain): Promise<void>;
  now?(): number;
  log?(event: SessionEvent): void;
  turnTimeoutMs?: number;
  /**
   * Scoring runs one model call per covered competency, so it needs a budget of
   * its own: a single turn's timeout would expire partway through and leave the
   * rest of the interview unscored.
   */
  scoringTimeoutMs?: number;
};

type SessionSnapshot = {
  active: boolean;
  model?: string;
  brain?: InterviewBrain;
  practice?: boolean;
  rubricVersionId?: string;
  flowState: FlowState;
  answers: AnswerRecord[];
  transcript: ConversationMessage[];
  pendingEndConfirmation: boolean;
  startedAtMs?: number;
};

type AnswerOptions = {
  /**
   * Whether this turn answers the outstanding competency question. A spoken
   * "no" that declines the wrap-up is conversation, not an answer.
   */
  recordAnswer: boolean;
  /** Delivery cues are routing context only; they are never scored. */
  delivery?: DeliveryCue;
};

/**
 * The interview session: one rubric, one conversation, one turn at a time.
 * Structure is decided here and by the engine's state machine; the local model
 * only ever phrases the action those choose.
 */
export function createSession(dependencies: SessionDependencies) {
  const now = dependencies.now ?? (() => Date.now());
  const log = dependencies.log ?? (() => {});
  const saveCompleted = dependencies.saveCompleted ?? (async () => undefined);

  let activeBrain: InterviewBrain | undefined;
  let activeRubric: Rubric | undefined;
  let activeRubricVersionId: string | undefined;
  let activeSourceText: string | undefined;
  let activeCandidateBrief: string | undefined;
  let answerMode: AnswerMode = "voice";
  let practice = false;
  let conversation: ConversationMessage[] = [];
  let answers: AnswerRecord[] = [];
  let pendingQuestion = "";
  let pendingCompetencyId: string | undefined;
  let turnInProgress = false;
  let pendingEndConfirmation = false;
  let pendingRecord: SessionRecord | undefined;
  let flowState = createFlowState();
  let startedAtMs = 0;
  let reframesForQuestion = 0;

  function elapsedMs(): number {
    return now() - startedAtMs;
  }

  function sessionRubric(): Rubric {
    if (!activeRubric) {
      throw new Error("Start an interview before answering");
    }
    return activeRubric;
  }

  function brainLabel(brain: InterviewBrain): string {
    return (
      dependencies.brainLabel?.(brain) ??
      (brain.kind === "local" ? brain.model : brain.providerId)
    );
  }

  function requireBrain(): InterviewBrain {
    if (!activeBrain) {
      throw new Error("Start an interview before recording an answer");
    }
    return activeBrain;
  }

  function withTurnSignal<T>(
    run: (signal: AbortSignal | undefined) => Promise<T>,
  ): Promise<T> {
    const timeout = dependencies.turnTimeoutMs;
    if (timeout === undefined) {
      return run(undefined);
    }
    return run(AbortSignal.timeout(timeout));
  }

  function scoringSignal(): AbortSignal | undefined {
    const timeout = dependencies.scoringTimeoutMs;
    return timeout === undefined ? undefined : AbortSignal.timeout(timeout);
  }

  /**
   * A text interview never synthesizes speech: its reply is already the
   * transcript line and the caption, and the machine that needs text mode is
   * the one least likely to have a speech engine running.
   *
   * Wrapping the dependency rather than skipping calls at each site is
   * deliberate. The engine synthesizes the interviewer's reply, its guardrail
   * replies and its reframes inside `respondToCandidate`, so a skip at this
   * layer alone would still call Piper on every typed turn — and any future
   * call site would reintroduce the cost. Wrapping makes "text mode" one
   * property of the turn's providers instead of a rule every caller must
   * remember. Voice mode keeps the real dependency, and keeps failing loudly.
   */
  function silenceSpeech(providers: VoiceTurnDependencies): VoiceTurnDependencies {
    return {
      ...providers,
      textToSpeech: {
        synthesize: async () => new Uint8Array(),
      },
    };
  }

  function providersForTurn(brain: InterviewBrain): VoiceTurnDependencies {
    const providers = dependencies.providersFor(brain);
    return answerMode === "text" ? silenceSpeech(providers) : providers;
  }

  /** Audio for one reply, from the turn's providers (silent in text mode). */
  function replyAudio(brain: InterviewBrain, text: string): Promise<Uint8Array> {
    return withTurnSignal((signal) =>
      providersForTurn(brain).textToSpeech.synthesize(text, { signal }),
    );
  }

  async function speak(text: string): Promise<SpokenReply> {
    if (!activeBrain) {
      throw new Error("Start an interview before ending it");
    }
    // Voice mode must keep failing loudly: a question the candidate cannot
    // hear has to be visible, not silent.
    return { reply: text, audio: await replyAudio(activeBrain, text) };
  }

  /**
   * A turn whose whole job is to end the interview, spoken when speech output
   * works.
   *
   * The report is the deliverable, and both of these lines exist to finish the
   * interview rather than to ask anything. A machine with no audio output, or a
   * speech engine that has died, must not be able to strand a candidate who has
   * already done the work: the text still reaches the transcript and captions,
   * and an empty buffer tells the client there is nothing to play.
   */
  async function speakEnding(text: string): Promise<SpokenReply> {
    try {
      return await speak(text);
    } catch (error) {
      log({
        stage: "synthesis",
        detail: error instanceof Error ? error.message : "unknown error",
      });
      return { reply: text, audio: new Uint8Array() };
    }
  }

  async function startEndConfirmation(candidateText?: string): Promise<SpokenReply> {
    const spoken = await speakEnding(endConfirmationPrompt);
    conversation = [
      ...conversation,
      ...(candidateText
        ? [{ role: "candidate" as const, content: candidateText }]
        : []),
      { role: "interviewer", content: endConfirmationPrompt },
    ];
    pendingEndConfirmation = true;
    return spoken;
  }

  function recordAnswer(
    competencyId: string | undefined,
    question: string,
    answer: string,
  ): void {
    if (!competencyId) {
      return;
    }
    answers = [
      ...answers,
      {
        competencyId,
        question,
        answer: answer.trim(),
      },
    ];
  }

  async function answerCandidate(
    transcript: string,
    providers: VoiceTurnDependencies,
    options: AnswerOptions,
  ): Promise<SpokenReply> {
    const rubric = sessionRubric();
    // The competency and question the candidate was answering, which are not the
    // ones the directive below is about: the directive decides the NEXT question.
    const answeredCompetencyId = pendingCompetencyId;
    const answeredQuestion = pendingQuestion;
    const directive = nextDirective(rubric, flowState, elapsedMs());

    if (directive.type === "wrap_up") {
      // There is no follow-up turn to fail here, so this answer is kept.
      if (options.recordAnswer) {
        recordAnswer(answeredCompetencyId, answeredQuestion, transcript);
      }
      return startEndConfirmation(transcript);
    }

    const result = await withTurnSignal((signal) =>
      respondToCandidate({
        transcript,
        history: conversation,
        dependencies: providers,
        directive,
        signal,
        ...(options.delivery ? { delivery: options.delivery } : {}),
        systemPrompt: dependencies.systemPromptFor?.(
          rubric,
          activeSourceText,
          activeCandidateBrief,
        ),
      }),
    );

    // Recorded only now: an answer the interviewer never acknowledged is not
    // part of the interview, and counting it would double-count on a retry.
    if (options.recordAnswer) {
      recordAnswer(answeredCompetencyId, answeredQuestion, transcript);
    }

    flowState = applyDirective(flowState, directive);
    pendingCompetencyId = directiveCompetencyId(directive);
    pendingQuestion = result.reply;
    reframesForQuestion = 0;
    conversation = [
      ...conversation,
      { role: "candidate", content: result.transcript },
      { role: "interviewer", content: result.reply },
    ];
    return { reply: result.reply, audio: result.audio, transcript: result.transcript };
  }

  function lastInterviewerQuestion(): ConversationMessage | undefined {
    return [...conversation]
      .reverse()
      .find((message) => message.role === "interviewer");
  }

  function fallbackHelpReply(): string {
    const competency = pendingCompetencyId
      ? sessionRubric().competencies.find(
          (entry) => entry.id === pendingCompetencyId,
        )?.name
      : undefined;
    if (competency) {
      return `Of course. Let's make it concrete. Tell me about one time you worked on ${competency
        .toLowerCase()
        .replace(/[.!?]+$/, "")}, even in a small way. What did you do, and what happened?`;
    }
    return "Of course. Let's make it concrete. Tell me about any project you have worked on, even a small one. What did you build, and what was your part?";
  }

  /** Repeat the current question without consuming the answer or moving the flow. */
  async function repeatCurrentQuestion(transcript: string): Promise<SpokenReply> {
    const last = lastInterviewerQuestion();
    if (!last) {
      throw new Error("There is no question to repeat yet");
    }
    const reply = /^of course\b/i.test(last.content.trim())
      ? last.content
      : `Of course. ${last.content}`;
    conversation = [
      ...conversation,
      { role: "candidate", content: transcript },
      { role: "interviewer", content: reply },
    ];
    return speak(reply);
  }

  /** Let the candidate think or interrupt without treating it as an answer. */
  async function pauseCandidateTurn(transcript: string): Promise<SpokenReply> {
    const reply = "No rush. Take your time. I'm listening.";
    conversation = [
      ...conversation,
      { role: "candidate", content: transcript },
      { role: "interviewer", content: reply },
    ];
    return speak(reply);
  }

  /**
   * The candidate is confused or cannot answer. Rephrase the same question in
   * plainer words, give a concrete example or smaller first step, and ask again.
   * The meta turn is never recorded as a scored answer.
   */
  async function helpCandidate(
    transcript: string,
    providers: VoiceTurnDependencies,
    delivery?: DeliveryCue,
  ): Promise<SpokenReply> {
    const rubric = sessionRubric();
    const directive: QuestionDirective = {
      type: "clarify",
      ...(pendingCompetencyId ? { competencyId: pendingCompetencyId } : {}),
      questionSeed: pendingQuestion || "the current question",
      reframeAttempt: reframesForQuestion + 1,
    };
    reframesForQuestion += 1;
    try {
      const result = await withTurnSignal((signal) =>
        respondToCandidate({
          transcript,
          history: conversation,
          dependencies: providers,
          directive,
          signal,
          ...(delivery ? { delivery } : {}),
          systemPrompt: dependencies.systemPromptFor?.(
            rubric,
            activeSourceText,
            activeCandidateBrief,
          ),
        }),
      );
      conversation = [
        ...conversation,
        { role: "candidate", content: result.transcript },
        { role: "interviewer", content: result.reply },
      ];
      pendingQuestion = result.reply;
      return {
        reply: result.reply,
        audio: result.audio,
        transcript: result.transcript,
      };
    } catch (error) {
      // A small local model can still fail after retries. A concrete, generic
      // entry point is more useful than a dead interview.
      console.warn(
        "interview help fallback:",
        error instanceof Error ? error.message : "unknown error",
      );
      const reply = fallbackHelpReply();
      conversation = [
        ...conversation,
        { role: "candidate", content: transcript },
        { role: "interviewer", content: reply },
      ];
      pendingQuestion = reply;
      const spoken = await speak(reply);
      return { ...spoken, transcript };
    }
  }

  /**
   * The candidate asked to move on or declined the topic. Exhaust the current
   * follow-up budget without recording an answer, then let the normal flow move
   * to the next competency.
   */
  async function skipCandidateTurn(
    transcript: string,
    providers: VoiceTurnDependencies,
    delivery?: DeliveryCue,
  ): Promise<SpokenReply> {
    const rubric = sessionRubric();
    if (flowState.phase !== "competencies" || !flowState.currentCompetencyId) {
      return helpCandidate(transcript, providers, delivery);
    }
    flowState = skipCurrentCompetency(flowState, rubric);
    return answerCandidate(transcript, providers, {
      recordAnswer: false,
      ...(delivery ? { delivery } : {}),
    });
  }

  async function scoreAnswers(brain: InterviewBrain): Promise<InterviewReport | undefined> {
    const rubric = sessionRubric();
    try {
      return await scoreInterview({
        rubric,
        answers,
        judge: dependencies.judgeFor(
          brain,
          dependencies.scoringSystemPromptFor?.(
            rubric,
            activeSourceText,
            activeCandidateBrief,
          ) ??
            dependencies.systemPromptFor?.(
              rubric,
              activeSourceText,
              activeCandidateBrief,
            ),
        ),
        rubricVersionId: activeRubricVersionId,
        evaluatorModel: brainLabel(brain),
        signal: scoringSignal(),
      });
    } catch (error) {
      log({
        stage: "scoring",
        detail: error instanceof Error ? error.message : "unknown error",
      });
      return undefined;
    }
  }

  function closingScript(
    report: InterviewReport | undefined,
    hadAnswers: boolean,
  ): string {
    if (report) {
      return `${report.summary} ${endMessage}`;
    }
    return hadAnswers ? `${scoringUnavailableMessage} ${endMessage}` : endMessage;
  }

  async function handleCandidateTurn(
    transcript: string,
    providers: VoiceTurnDependencies,
    delivery?: DeliveryCue,
  ): Promise<SpokenReply> {
    const withTranscript = (reply: SpokenReply): SpokenReply => ({
      ...reply,
      transcript,
    });

    const intent = classifyCandidateIntent(transcript);
    if (intent.kind === "repeat") {
      return withTranscript(await repeatCurrentQuestion(transcript));
    }
    if (intent.kind === "pause") {
      return withTranscript(await pauseCandidateTurn(transcript));
    }

    if (pendingEndConfirmation) {
      const decision = interpretEndConfirmation(transcript);
      if (decision === "yes") {
        const hadAnswers = answers.length > 0;
        const report =
          hadAnswers && activeBrain ? await scoreAnswers(activeBrain) : undefined;
        // Clear the pending flag before speaking: a speech failure must not
        // leave the session stuck asking for the same confirmation again.
        pendingEndConfirmation = false;
        const closingText = closingScript(report, hadAnswers);
        // The final confirmation and closing line are part of the interview
        // too. Append them before building the record so a speech failure
        // cannot drop them from the saved transcript.
        conversation = [
          ...conversation,
          { role: "candidate", content: transcript },
          { role: "interviewer", content: closingText },
        ];
        // Build the record BEFORE speaking. If the closing line fails, the
        // interview is still complete and scored, so losing it because the
        // voice engine was unreachable would silently discard the whole thing.
        pendingRecord = {
          id: randomUUID(),
          rubricVersionId: activeRubricVersionId,
          rubric: activeRubric,
          seniority: activeRubric?.seniority ?? undefined,
          model: activeBrain ? brainLabel(activeBrain) : "",
          ...(practice ? { practice: true } : {}),
          ...(activeBrain && dependencies.routeAudit
            ? { routeAudit: dependencies.routeAudit(activeBrain) }
            : {}),
          startedAt: startedAtMs,
          endedAt: now(),
          transcript: conversation.map((msg) => ({
            role: msg.role,
            text: msg.content,
          })),
          answers: [...answers],
          report,
        };
        const closing = await speakEnding(closingText);
        return withTranscript(
          report
            ? { ...closing, endAfterPlayback: true, report }
            : { ...closing, endAfterPlayback: true },
        );
      }
      if (decision === "unclear") {
        return withTranscript(await speak(unclearConfirmationPrompt));
      }
      pendingEndConfirmation = false;
      flowState = declineEnd(flowState);
      // "no, keep going" is conversation, not an answer to the rubric.
      return withTranscript(
        await answerCandidate(transcript, providers, {
          recordAnswer: false,
          ...(delivery ? { delivery } : {}),
        }),
      );
    }

    if (intent.kind === "clarify" || intent.kind === "cant_answer") {
      return withTranscript(
        await helpCandidate(transcript, providers, delivery),
      );
    }
    if (intent.kind === "skip") {
      return withTranscript(
        await skipCandidateTurn(transcript, providers, delivery),
      );
    }

    if (detectEndInterviewRequest(transcript)) {
      return withTranscript(await startEndConfirmation(transcript));
    }
    return withTranscript(
      await answerCandidate(transcript, providers, {
        recordAnswer: true,
        ...(delivery ? { delivery } : {}),
      }),
    );
  }

  function requireIdle(): void {
    if (turnInProgress) {
      throw new Error("Wait for the current answer to finish");
    }
  }

  async function submitAudio(input: unknown): Promise<SpokenReply> {
    const brain = requireBrain();
    requireIdle();
    turnInProgress = true;
    try {
      const providers = providersForTurn(brain);
      const speechPrompt = dependencies.speechPrompt?.();
      const audio = validateAudio(input);
      const transcription = await withTurnSignal((signal) =>
        providers.speechToText.transcribe(audio, {
          signal,
          ...(speechPrompt ? { prompt: speechPrompt } : {}),
        }),
      );
      const transcript = transcription.text.trim().slice(0, maxTranscriptCharacters);
      if (!transcript) {
        throw new VoiceTurnError("No speech was recognized");
      }
      const startedAt = now();
      const reply = await handleCandidateTurn(
        transcript,
        providers,
        analyzeDelivery(transcript, audio),
      );
      log({ stage: "turn", durationMs: now() - startedAt });
      return reply;
    } finally {
      turnInProgress = false;
    }
  }

  async function submitText(input: unknown): Promise<SpokenReply> {
    if (typeof input !== "string" || !input.trim()) {
      throw new Error("Type an answer first");
    }
    if (input.length > maxTypedAnswerCharacters) {
      throw new Error(
        `That answer is ${input.length} characters. Keep it under ${maxTypedAnswerCharacters}.`,
      );
    }
    const brain = requireBrain();
    requireIdle();
    turnInProgress = true;
    try {
      return await handleCandidateTurn(input.trim(), providersForTurn(brain));
    } finally {
      turnInProgress = false;
    }
  }

  async function start(
    model: unknown,
    rubricVersionId?: unknown,
    options?: {
      practice?: boolean;
      brainProviderId?: string;
      candidateBrief?: string;
      answerMode?: AnswerMode;
    },
  ): Promise<SpokenReply> {
    requireIdle();
    // Claimed for the whole start: two overlapping starts would otherwise both
    // pass the guard and the second would silently replace the first session.
    turnInProgress = true;
    try {
      const localModel = typeof model === "string" ? model.trim() : "";
      const providerId =
        typeof options?.brainProviderId === "string"
          ? options.brainProviderId.trim()
          : "";
      if (!providerId && !localModel) {
        throw new Error("Choose an installed local model or a wired cloud brain");
      }
      if (rubricVersionId !== undefined && typeof rubricVersionId !== "string") {
        throw new Error("That rubric reference is not valid");
      }
      const brain: InterviewBrain = providerId
        ? {
            kind: "provider",
            providerId,
            ...(localModel ? { fallbackModel: localModel } : {}),
          }
        : { kind: "local", model: localModel };
      // Checked before anything is spoken, so the candidate is never told an
      // interview has begun against a brain that cannot answer.
      await dependencies.assertBrainReady(brain);
      // The mode is fixed for the whole session, before the opening is
      // produced: a text interview must not synthesize once, and a voice one
      // must not quietly stop.
      answerMode = options?.answerMode === "text" ? "text" : "voice";

      const { rubric, versionId, sourceText } = await dependencies.resolveRubric(
        typeof rubricVersionId === "string" ? rubricVersionId : undefined,
      );
      activeSourceText = sourceText;
      activeCandidateBrief =
        typeof options?.candidateBrief === "string"
          ? options.candidateBrief.trim().slice(0, 2_000) || undefined
          : undefined;
      const opening =
        dependencies.openingMode === "competency"
          ? competencyOpeningDirective(rubric)
          : openingDirective();
      const systemPrompt =
        dependencies.openingSystemPromptFor?.(
          rubric,
          activeSourceText,
          activeCandidateBrief,
        ) ??
        dependencies.systemPromptFor?.(
          rubric,
          activeSourceText,
          activeCandidateBrief,
        );
      const openingQuestion = await withTurnSignal((signal) =>
        dependencies.openingQuestion(brain, opening, signal, systemPrompt),
      );
      const audio = await replyAudio(brain, openingQuestion);

      activeBrain = brain;
      activeRubric = rubric;
      activeRubricVersionId = versionId;
      practice = options?.practice === true;
      conversation = [{ role: "interviewer", content: openingQuestion }];
      answers = [];
      pendingQuestion = openingQuestion;
      pendingCompetencyId = directiveCompetencyId(opening);
      flowState = applyDirective(createFlowState(), opening);
      startedAtMs = now();
      pendingEndConfirmation = false;
      reframesForQuestion = 0;
      return { reply: openingQuestion, audio };
    } finally {
      turnInProgress = false;
    }
  }

  async function requestEnd(): Promise<SpokenReply> {
    if (!activeBrain) {
      throw new Error("Start an interview before ending it");
    }
    requireIdle();
    turnInProgress = true;
    try {
      return await startEndConfirmation();
    } finally {
      turnInProgress = false;
    }
  }

  async function end(options?: {
    clearTranscript?: boolean;
    metrics?: ClientSessionMetrics;
  }): Promise<void> {
    requireIdle();
    // Persist a completed interview before clearing state. A practice run is
    // shown in the report but never written to the library.
    if (pendingRecord) {
      if (!pendingRecord.practice) {
        try {
          const record = options?.clearTranscript
            ? { ...pendingRecord, transcript: [] as SessionRecord["transcript"] }
            : pendingRecord;
          if (options?.clearTranscript) {
            delete record.answers;
          }
          if (options?.metrics) {
            record.metrics = options.metrics;
          }
          await saveCompleted(record);
        } catch {
          // Best-effort persistence; a failure must not block session teardown.
        }
      }
      pendingRecord = undefined;
    }
    // Release a local model's KV cache now that the interview is over, so it
    // does not stay resident for the idle window. A cloud brain is a no-op.
    const brainToUnload = activeBrain;
    if (brainToUnload && dependencies.unloadBrain) {
      try {
        await dependencies.unloadBrain(brainToUnload);
      } catch {
        // Best-effort: the model will still unload when its keep_alive expires.
      }
    }
    activeBrain = undefined;
    activeRubric = undefined;
    activeRubricVersionId = undefined;
    practice = false;
    answerMode = "voice";
    conversation = [];
    answers = [];
    pendingQuestion = "";
    pendingCompetencyId = undefined;
    pendingEndConfirmation = false;
    reframesForQuestion = 0;
    flowState = createFlowState();
    startedAtMs = 0;
  }

  function snapshot(): SessionSnapshot {
    return {
      active: activeBrain !== undefined,
      ...(activeBrain ? { model: brainLabel(activeBrain), brain: activeBrain } : {}),
      practice,
      rubricVersionId: activeRubricVersionId,
      flowState,
      answers,
      transcript: conversation,
      pendingEndConfirmation,
      ...(startedAtMs > 0 ? { startedAtMs } : {}),
    };
  }

  async function repeatLastQuestion(): Promise<SpokenReply> {
    requireIdle();
    const last = lastInterviewerQuestion();
    if (!last) {
      throw new Error("There is no question to repeat yet");
    }
    conversation = [
      ...conversation,
      { role: "interviewer", content: last.content },
    ];
    return speak(last.content);
  }

  return {
    startSession: start,
    submitAudio,
    submitText,
    requestEndConfirmation: requestEnd,
    repeatLastQuestion,
    endSession: end,
    snapshot,
    turnInProgress: () => turnInProgress,
  };
}

export type InterviewSession = ReturnType<typeof createSession>;
