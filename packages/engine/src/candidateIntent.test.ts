import { describe, expect, it } from "vitest";
import { classifyCandidateIntent } from "./candidateIntent";

describe("candidate intent", () => {
  it.each([
    "Can you repeat the question?",
    "Could you say that again?",
    "Please repeat that.",
    "I didn't catch that.",
    "Sorry, what?",
  ])("recognises a repeat request: %s", (text) => {
    expect(classifyCandidateIntent(text)).toEqual({ kind: "repeat" });
  });

  it.each([
    "I don't understand the question.",
    "Can you explain that in simpler words?",
    "What do you mean by idempotency?",
    "Could you give me an example?",
    "Can I ask a quick question before I answer?",
  ])("recognises a request for help: %s", (text) => {
    expect(classifyCandidateIntent(text)).toMatchObject({ kind: "clarify" });
  });

  it.each([
    "I don't know.",
    "I have no idea.",
    "I haven't worked on that.",
    "No experience with that.",
    "I can't remember.",
    "Not sure.",
  ])("recognises an answer the candidate cannot give: %s", (text) => {
    expect(classifyCandidateIntent(text)).toMatchObject({ kind: "cant_answer" });
  });

  it("does not treat a developed answer containing a hesitation as a refusal", () => {
    expect(
      classifyCandidateIntent(
        "I did not know the p95 at first, but I measured it with a histogram and then cut it in half.",
      ),
    ).toEqual({ kind: "answer" });
    expect(
      classifyCandidateIntent(
        "I have no experience with Kafka, but I built the same retry pattern on RabbitMQ.",
      ),
    ).toEqual({ kind: "answer" });
    expect(
      classifyCandidateIntent(
        "We had to move on from the incident and rebuild the queue before the next release.",
      ),
    ).toEqual({ kind: "answer" });
  });

  it.each(["Wait.", "Hold on.", "Let me think.", "Give me a moment."])(
    "recognises a pause: %s",
    (text) => {
      expect(classifyCandidateIntent(text)).toMatchObject({ kind: "pause" });
    },
  );

  it.each([
    "Can we move on?",
    "Next question, please.",
    "I'd rather not answer that.",
    "Skip this topic.",
    "Pass.",
  ])("recognises a request to move on: %s", (text) => {
    expect(classifyCandidateIntent(text)).toMatchObject({ kind: "skip" });
  });

  it("leaves ordinary answers alone", () => {
    expect(
      classifyCandidateIntent(
        "I built the idempotency key in the write path and measured duplicate charges.",
      ),
    ).toEqual({ kind: "answer" });
  });
});
