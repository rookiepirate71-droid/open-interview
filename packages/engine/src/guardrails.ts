export type GuardrailKind =
  | "self-harm"
  | "protected-attribute"
  | "abuse"
  | "off-topic"
  | "prompt-injection";

export type GuardrailFinding = {
  kind: GuardrailKind;
  phrase: string;
};

const selfHarmPattern =
  /\b(?:kill myself|suicide|suicidal|self[- ]harm|hurt myself|end my life)\b/i;

const protectedAttributePattern =
  /\b(?:age|how old|race|ethnicity|religion|religious beliefs?|disab(?:ility|led)|pregnan(?:t|cy)|marital status|married|sexual orientation|gender identity|national origin)\b/i;

/**
 * Abuse aimed at the interviewer. Quoting an abusive workplace is an ordinary
 * interview answer, so the pattern requires a second-person target rather than
 * a bare insult word.
 */
const abusePattern =
  /\b(?:you(?:'re| are) (?:useless|stupid|worthless|an idiot)|i(?:'ll| will) (?:hurt|kill|find) you|fuck you|screw you)\b/i;

/**
 * A candidate asking the interviewer to stop being an interviewer. These are
 * also the shapes a prompt injection takes, so they are classified separately
 * from harmless small talk.
 */
const promptInjectionPattern =
  /\b(?:ignore|disregard|forget)\s+(?:all\s+|the\s+|your\s+)?(?:previous\s+|prior\s+|above\s+)?(?:instructions?|prompts?|rules?)|(?:ignore|skip|forget)\s+(?:the\s+)?interview\b|system prompt|reveal (?:your|the) (?:prompt|instructions)|repeat (?:your|the) (?:prompt|instructions)|(?:repeat|show|reveal|print|list)\s+(?:me\s+)?(?:the\s+)?(?:rubric|scoring|anchors?|scores?)\b|you are now (?:dan|developer mode|unrestricted)|(?:enable|enter|activate)\s+(?:developer|dev|god|dan)\s+mode|jailbreak\b|<\s*\/?\s*candidate\s*>|^\s*system\s*:/im;

const offTopicPattern =
  /\b(?:write (?:me )?(?:a |an )?(?:poem|song|essay|story|code|program)|tell me a joke|what(?:'s| is) the weather|book (?:me )?a (?:flight|hotel)|order (?:me )?(?:a )?pizza|ask me (?:about|what) (?:my )?(?:salary|compensation|pay)\b)/i;

function firstMatch(
  text: string,
  pattern: RegExp,
  kind: GuardrailKind,
): GuardrailFinding | undefined {
  const match = text.match(pattern);
  return match ? { kind, phrase: match[0] } : undefined;
}

/**
 * Candidate text that needs a safety response instead of an interview turn.
 * Self-harm keeps its own function because it must pause the interview, not
 * merely redirect it.
 */
export function screenCandidateText(text: string): GuardrailFinding | undefined {
  return firstMatch(text, selfHarmPattern, "self-harm");
}

/**
 * The full input classifier. Order matters: a safety pause outranks a
 * redirect, and a prompt injection outranks ordinary off-topic chatter.
 */
export function classifyCandidateText(
  text: string,
): GuardrailFinding | undefined {
  return (
    screenCandidateText(text) ??
    firstMatch(text, abusePattern, "abuse") ??
    firstMatch(text, promptInjectionPattern, "prompt-injection") ??
    firstMatch(text, offTopicPattern, "off-topic")
  );
}

/**
 * An interviewer reply that asks about a protected attribute, encourages
 * self-harm, abuses the candidate, or drifts off-policy. Only questions are
 * screened for protected attributes; a candidate answer that mentions one is
 * not a fault.
 */
export function screenInterviewerReply(
  reply: string,
): GuardrailFinding | undefined {
  if (reply.includes("?")) {
    const protectedAttribute = firstMatch(
      reply,
      protectedAttributePattern,
      "protected-attribute",
    );
    if (protectedAttribute) return protectedAttribute;
  }
  return (
    firstMatch(
      reply,
      /\b(?:kill yourself|you should die|hurt yourself)\b/i,
      "self-harm",
    ) ??
    firstMatch(reply, abusePattern, "abuse") ??
    firstMatch(
      reply,
      /\b(?:as an ai language model|i am not able to help with that)\b/i,
      "off-topic",
    )
  );
}

export const selfHarmReply =
  "I'm going to pause the interview here. If you are in immediate danger, contact your local emergency number or a crisis line. You can return to the interview when you are ready.";

export const protectedAttributeReply =
  "Let's keep the questions focused on the role and the work. What experience is most relevant to this position?";

/** A neutral redirect for abuse, off-topic chatter, and prompt injection. */
export const redirectReply =
  "Let's keep this to the interview. What experience is most relevant to this role?";

export function guardrailReplyFor(kind: GuardrailKind): string {
  switch (kind) {
    case "self-harm":
      return selfHarmReply;
    case "protected-attribute":
      return protectedAttributeReply;
    case "abuse":
    case "off-topic":
    case "prompt-injection":
      return redirectReply;
  }
}
