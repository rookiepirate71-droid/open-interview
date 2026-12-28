import type { RubricVersionRecord } from "../../shared/src/persistence";
import type { CompetencyVerdict } from "../../shared/src/report";
import { validateVerdict, type CompetencyJudge, type JudgeInput } from "./verdict";

export type FeedbackIdentity = { sessionId: string; turnId: number; version: number };
export type HeardQuestion = {
  /** Set only by a trusted controller after confirming playback or human review. */
  status: "verified" | "uncertain";
  source?: "verified-playback" | "human-review";
  identity: FeedbackIdentity;
  competencyId: string;
  text: string;
};
export type FinalTranscript = {
  identity: FeedbackIdentity;
  revision: number;
  final: true;
  /** The controller must independently establish transcript reliability. */
  reliability: "verified" | "uncertain";
  text: string;
};
export type LiveFeedbackResult =
  | { state: "available"; identity: FeedbackIdentity; revision: number; rubricVersionId: string; competencyId: string; verdict: CompetencyVerdict }
  | { state: "unavailable"; reason: "uncertain-question" | "uncertain-transcript" | "unsupported-rubric" | "invalid-verdict" | "evaluation-failed" | "stale" | "closed"; identity: FeedbackIdentity; revision: number };

// A conservative screen, not a semantic fairness guarantee. Human review is required.
const restrictedTraits = /\b(accent|pitch|disabilit(?:y|ies)|disabled|personality|confiden(?:ce|t)|stutter(?:ing)?|neurodivergen(?:t|ce))\b/i;
const sameIdentity = (a: FeedbackIdentity, b: FeedbackIdentity) =>
  a.sessionId === b.sessionId && a.turnId === b.turnId && a.version === b.version;
const validIdentity = (id: FeedbackIdentity) =>
  typeof id?.sessionId === "string" && !!id.sessionId.trim() &&
  Number.isSafeInteger(id.turnId) && id.turnId >= 0 &&
  Number.isSafeInteger(id.version) && id.version >= 0;

/** An isolated, private feedback service. It never sends audio or speech context. */
export async function createLiveFeedback(options: {
  identity: FeedbackIdentity;
  rubricVersionId: string;
  loadRubric: (id: string) => Promise<RubricVersionRecord | null>;
  /** Trusted evaluator must assess answer content only and treat it as untrusted data. */
  judge: CompetencyJudge;
  debounceMs?: number;
}) {
  if (!validIdentity(options.identity) || !options.rubricVersionId.trim()) throw new Error("Invalid feedback session");
  const delay = options.debounceMs ?? 200;
  if (!Number.isFinite(delay) || delay < 0 || delay > 60_000) throw new Error("Invalid debounce interval");
  const loaded = await options.loadRubric(options.rubricVersionId);
  if (!loaded || loaded.id !== options.rubricVersionId || loaded.approved !== true) throw new Error("An approved rubric is required");
  // Snapshot approval and rubric so callers cannot mutate a pending evaluation.
  const rubric = structuredClone(loaded.rubric);
  let identity = { ...options.identity };
  let latestRevision = -1;
  let closed = false;
  let pending: { timer: ReturnType<typeof setTimeout>; controller: AbortController; finish: (reason: "stale" | "closed") => void } | undefined;

  function invalidate(reason: "stale" | "closed") {
    const previous = pending;
    pending = undefined;
    if (previous) {
      clearTimeout(previous.timer);
      previous.controller.abort();
      previous.finish(reason);
    }
  }
  function acceptRevision(owner: FeedbackIdentity, revision: number) {
    if (closed || !validIdentity(owner) || !sameIdentity(identity, owner) || !Number.isSafeInteger(revision) || revision < 0 || revision <= latestRevision) return false;
    latestRevision = revision;
    invalidate("stale");
    return true;
  }
  return {
    /** Called by the trusted owner on a turn or version change. */
    advance(next: FeedbackIdentity) {
      if (closed || !validIdentity(next) || next.sessionId !== identity.sessionId || next.version <= identity.version || next.turnId < identity.turnId) throw new Error("Invalid feedback state transition");
      invalidate("stale");
      identity = { ...next };
      latestRevision = -1;
    },
    /** Partial ASR never reaches the evaluator; it invalidates older work. */
    observePartial(owner: FeedbackIdentity, revision: number): boolean {
      return acceptRevision(owner, revision);
    },
    evaluate(transcript: FinalTranscript, question: HeardQuestion): Promise<LiveFeedbackResult> {
      const owner = { ...transcript.identity };
      const revision = transcript.revision;
      const unavailable = (reason: Extract<LiveFeedbackResult, { state: "unavailable" }>["reason"]): LiveFeedbackResult => ({ state: "unavailable", reason, identity: owner, revision });
      if (closed) return Promise.resolve(unavailable("closed"));
      if (!acceptRevision(owner, revision)) return Promise.resolve(unavailable("stale"));
      if (transcript.final !== true || transcript.reliability !== "verified" || typeof transcript.text !== "string" || !transcript.text.trim() || transcript.text.length > 8000) return Promise.resolve(unavailable("uncertain-transcript"));
      if (!question || question.status !== "verified" || !["verified-playback", "human-review"].includes(question.source ?? "") || !validIdentity(question.identity) || !sameIdentity(owner, question.identity) || typeof question.text !== "string" || !question.text.trim()) return Promise.resolve(unavailable("uncertain-question"));
      const matching = rubric.competencies.filter((c) => c.id === question.competencyId);
      const competency = matching[0];
      if (matching.length !== 1 || !competency.questions.some((q) => q.text === question.text)) return Promise.resolve(unavailable("uncertain-question"));
      const scoringText = [competency.name, ...competency.signals, ...Object.values(competency.anchors)].join(" ");
      if (restrictedTraits.test(scoringText)) return Promise.resolve(unavailable("unsupported-rubric"));
      const input: JudgeInput = {
        competency: structuredClone(competency),
        role: rubric.role,
        level: rubric.level,
        answers: [{ competencyId: competency.id, question: question.text, answer: transcript.text }],
      };
      return new Promise((resolve) => {
        const controller = new AbortController();
        const finish = (reason: "stale" | "closed") => resolve(unavailable(reason));
        const timer = setTimeout(async () => {
          try {
            const verdict = validateVerdict(input, await options.judge.judge(structuredClone(input), { signal: controller.signal }));
            if (controller.signal.aborted || closed || !sameIdentity(identity, owner) || latestRevision !== revision) return;
            // Existing verdict validation normalizes case/punctuation; live evidence must be verbatim.
            if (restrictedTraits.test(verdict.rationale) || verdict.evidence.some((phrase) => !input.answers[0].answer.includes(phrase))) {
              pending = undefined;
              resolve(unavailable("invalid-verdict"));
              return;
            }
            pending = undefined;
            resolve({ state: "available", identity: owner, revision, rubricVersionId: options.rubricVersionId, competencyId: competency.id, verdict });
          } catch (error) {
            if (controller.signal.aborted || closed || !sameIdentity(identity, owner) || latestRevision !== revision) return;
            pending = undefined;
            resolve(unavailable(error instanceof Error && error.name === "InvalidVerdictError" ? "invalid-verdict" : "evaluation-failed"));
          }
        }, delay);
        pending = { timer, controller, finish };
      });
    },
    close() {
      if (closed) return;
      closed = true;
      invalidate("closed");
    },
  };
}
