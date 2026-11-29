import { normalizeText } from "../../shared/src/text";

type EndConfirmation = "yes" | "no" | "unclear";

const normalize = normalizeText;

export function detectEndInterviewRequest(text: string): boolean {
  const normalized = normalize(text);
  // A negated exit verb is a request to keep going, not a request to stop.
  if (
    /\b(?:don't|do not|not|never)\s+(?:(?:want|need|would like)\s+to\s+)?(?:end|finish|stop|wrap up|close)\b/.test(
      normalized,
    )
  ) {
    return false;
  }
  return (
    /\b(?:end|finish|stop|wrap up|close)\b.{0,32}\b(?:interview|session)\b/.test(
      normalized,
    ) ||
    /\b(?:i'm done|i am done|that's all|thats all|i need to go|i have to leave)\b/.test(
      normalized,
    ) ||
    /\b(?:i|we)\s+(?:want|need|would like)\s+to\s+(?:end|finish|stop|wrap up)\b/.test(
      normalized,
    )
  );
}

/**
 * Phrases that mean "do not stop yet", checked against the whole sentence
 * rather than the first word: an affirmative opener ("sure", "yeah") in front of
 * one of these is still a decline.
 */
const continuePhrases =
  /\b(?:keep going|carry on|continue|keep talking|one more|another question|ask me another|have more|more to say|i have more|not done|not finished)\b/;

export function interpretEndConfirmation(text: string): EndConfirmation {
  const normalized = normalize(text);
  const firstWord = normalized.split(" ")[0];
  const affirmative = new Set([
    "yes",
    "yeah",
    "yep",
    "yup",
    "sure",
    "affirmative",
  ]);
  const negative = new Set(["no", "nope", "nah"]);

  if (negative.has(firstWord) || /^(?:not yet|keep going|continue)\b/.test(normalized)) {
    return "no";
  }
  if (continuePhrases.test(normalized)) {
    return "no";
  }
  if (
    affirmative.has(firstWord) &&
    !/\b(?:no|not|don't|do not|but)\b/.test(normalized)
  ) {
    return "yes";
  }
  return "unclear";
}
