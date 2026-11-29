/**
 * Small, deterministic classifier for the things a candidate says *about* the
 * interview rather than *as* an answer.
 *
 * It runs before the model so a request to repeat the question cannot be
 * scored as an answer, and a confused candidate gets help instead of a new
 * competency question.
 */

export type CandidateIntent =
  | { kind: "answer" }
  | { kind: "repeat" }
  | { kind: "clarify"; text: string }
  | { kind: "cant_answer"; text: string }
  | { kind: "pause"; text: string }
  | { kind: "skip"; text: string };

const repeatPattern =
  /\b(?:(?:can|could|would|will) you (?:please )?(?:repeat|say (?:that|it) again|run (?:that|it) by me again)|(?:please )?(?:repeat (?:the|that) question|repeat that|say (?:that|it) again|come again|pardon(?: me)?)|sorry[,\s]+what|what (?:was|is) the question|i (?:didn'?t|did not) (?:catch|hear|get) (?:that|the question))\b/i;

const clarifyPattern =
  /\b(?:i (?:don'?t|do not) (?:understand|follow|get)(?: (?:the |that |this )?(?:question|what you(?:'re| are) asking|it))?|(?:can|could|would) you (?:please )?(?:explain|clarify|rephrase|simplify|put (?:that|it) (?:another|a simpler) way|break (?:that|it) down)|what do you mean(?: by [^?]+)?|(?:in )?simpler terms|(?:give me|can you give me|what(?:'s| is)) an example|i(?:'m| am) not sure (?:what|how) (?:you(?:'re| are) asking|to answer)|(?:can|could) you help me understand|(?:can|could|may) i ask (?:a|one) (?:quick )?question|quick question|before i answer)\b/i;

const cantAnswerPattern =
  /\b(?:i (?:don'?t|do not) know|i have no idea|i haven'?t (?:done|worked on|experienced|had|come across)|i have no experience|no experience (?:with|in|on)|i can'?t remember|i don'?t remember|no example|i (?:can'?t|cannot) (?:answer|think of (?:one|an example)))\b/i;

const shortNotSurePattern = /^(?:i(?:'m| am) )?not sure[.!?]*$/i;

const pausePattern =
  /^(?:wait|hold on|one (?:second|moment)|give me (?:a|one) (?:second|moment|minute)|let me think|just a (?:second|moment)|i need (?:a|one) (?:second|moment|minute))[.!?]*$/i;

const skipPattern =
  /\b(?:(?:can|could|shall) we (?:please )?(?:move on|skip (?:this|that|it|this topic|this question)|go on|try a different (?:question|topic))|(?:let'?s|let us) (?:move on|skip (?:this|that|it)|go on|try a different (?:question|topic))|move on|next question|skip (?:this|that|it|this topic|this question)|i(?:'d| would) rather not (?:answer|say|talk about (?:this|that))|i(?:'d| would) prefer not to (?:answer|say))\b/i;

const wholeSkipPattern = /^(?:pass|skip)[.!?]*$/i;

const reasoningPattern =
  /\b(?:because|but|although|though|however|so|then|we|i(?:'d| would)|i (?:did|built|led|measured|worked|used|made|ran))\b/i;

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * A short "I'm not sure" can mean the candidate is stuck, but a developed
 * answer that happens to contain the same words is still an answer.
 */
function isCantAnswer(text: string): boolean {
  if (shortNotSurePattern.test(text)) return true;
  if (!cantAnswerPattern.test(text)) return false;
  return !(wordCount(text) > 10 && reasoningPattern.test(text));
}

function isSkip(text: string): boolean {
  if (wholeSkipPattern.test(text)) return true;
  if (!skipPattern.test(text)) return false;
  // "We had to move on from the incident" is an answer, not a request to
  // change topic. Keep the topic-change reading for short utterances.
  return wordCount(text) <= 10;
}

export function classifyCandidateIntent(text: string): CandidateIntent {
  const trimmed = text.trim();
  if (!trimmed) return { kind: "answer" };

  if (repeatPattern.test(trimmed)) return { kind: "repeat" };
  if (isSkip(trimmed)) {
    return { kind: "skip", text: trimmed };
  }
  if (clarifyPattern.test(trimmed)) return { kind: "clarify", text: trimmed };
  if (isCantAnswer(trimmed)) return { kind: "cant_answer", text: trimmed };
  if (pausePattern.test(trimmed)) return { kind: "pause", text: trimmed };
  return { kind: "answer" };
}
