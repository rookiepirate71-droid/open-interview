import { describe, expect, it } from "vitest";
import {
  detectEndInterviewRequest,
  interpretEndConfirmation,
} from "./interviewExit";

describe("interview exit intent", () => {
  it("recognizes a spoken request to end the interview", () => {
    expect(
      detectEndInterviewRequest(
        "I think I'm done. Can we end the interview now?",
      ),
    ).toBe(true);
  });

  it("does not confuse normal interview content with an exit request", () => {
    expect(
      detectEndInterviewRequest(
        "We ended the migration by moving one service at a time.",
      ),
    ).toBe(false);
  });

  it("does not treat a request not to end as an exit request", () => {
    expect(detectEndInterviewRequest("Don't end the interview yet.")).toBe(false);
    expect(
      detectEndInterviewRequest("I do not want to end the interview."),
    ).toBe(false);
    expect(detectEndInterviewRequest("Never stop the interview.")).toBe(false);
  });

  it("requires a clear yes or no before ending the session", () => {
    expect(interpretEndConfirmation("Yes, end the interview.")).toBe("yes");
    expect(interpretEndConfirmation("No, I'd like to continue.")).toBe("no");
    expect(interpretEndConfirmation("I'm not sure yet.")).toBe("unclear");
  });

  it("reads an affirmative opener followed by a request to continue as a no", () => {
    // The candidate is declining to stop; ending here would cut the interview
    // off against an explicit request to carry on.
    expect(interpretEndConfirmation("Sure, let's keep going.")).toBe("no");
    expect(interpretEndConfirmation("Yeah, one more question please.")).toBe("no");
    expect(interpretEndConfirmation("Yep, let's continue.")).toBe("no");
    expect(interpretEndConfirmation("Sure, I have more to say.")).toBe("no");
    expect(interpretEndConfirmation("Yup, carry on.")).toBe("no");
  });

  it("still ends on a plain affirmative that asks for nothing more", () => {
    expect(interpretEndConfirmation("Yes.")).toBe("yes");
    expect(interpretEndConfirmation("Yes, end it there.")).toBe("yes");
    expect(interpretEndConfirmation("Sure, that's everything.")).toBe("yes");
  });
});
