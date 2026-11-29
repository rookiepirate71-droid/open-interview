import { describe, expect, it } from "vitest";
import { appendLine, fromStoredTranscript } from "./transcript";

describe("appendLine", () => {
  it("returns a new array without mutating the input", () => {
    const original = [{ id: "line-1", role: "interviewer" as const, text: "Q" }];
    const next = appendLine(original, { role: "candidate", text: "A" }, () => "fixed");

    expect(original).toHaveLength(1);
    expect(next).toHaveLength(2);
    expect(next[1]).toEqual({ id: "fixed", role: "candidate", text: "A" });
  });

  it("generates unique ids by default", () => {
    const first = appendLine([], { role: "candidate", text: "A" });
    const second = appendLine([], { role: "candidate", text: "B" });

    expect(first[0].id).not.toBe(second[0].id);
    expect(first[0].id).toMatch(/^line-\d+$/);
  });
});

describe("fromStoredTranscript", () => {
  it("re-keys a stored transcript by position", () => {
    expect(
      fromStoredTranscript({
        id: "s1",
        transcript: [
          { role: "interviewer", text: "Q" },
          { role: "candidate", text: "A" },
        ],
      }),
    ).toEqual([
      { id: "stored-s1-0", role: "interviewer", text: "Q" },
      { id: "stored-s1-1", role: "candidate", text: "A" },
    ]);
  });

  it("treats an omitted transcript as empty", () => {
    expect(fromStoredTranscript({ id: "s1" })).toEqual([]);
  });
});
