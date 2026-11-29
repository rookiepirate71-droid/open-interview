import { describe, expect, it } from "vitest";
import { createBrowserTestApi } from "./browserTestApi";

describe("browser test API", () => {
  it("maps the local test server responses to the desktop voice API", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input);
      requests.push({ url, init });

      if (url.endsWith("/models")) {
        return Response.json({ models: ["llama3.2:latest"] });
      }
      if (url.endsWith("/submit")) {
        return Response.json({
          reply: "Thanks. The interview is ending now.",
          audioBase64: "CQgH",
          endAfterPlayback: true,
        });
      }
      return Response.json({
        reply: "Tell me more.",
        audioBase64: "CQgH",
      });
    };
    const api = createBrowserTestApi(fetcher);

    expect(await api.listModels()).toEqual(["llama3.2:latest"]);
    const opening = await api.startSession("llama3.2:latest");
    expect(opening).toEqual({
      reply: "Tell me more.",
      audio: new Uint8Array([9, 8, 7]),
    });

    const answer = new Uint8Array([1, 2, 3, 4]);
    const next = await api.submitAudio(answer);
    expect(next.audio).toEqual(new Uint8Array([9, 8, 7]));
    expect(next.endAfterPlayback).toBe(true);
    expect([...new Uint8Array(requests[2].init?.body as ArrayBuffer)]).toEqual([
      1, 2, 3, 4,
    ]);
    await api.requestEndConfirmation();
    const metrics = {
      audioLevelPeak: 0,
      audioLevelAverage: 0,
      deviceChanges: 0,
      reconnects: 0,
      droppedTurns: 0,
      turnCount: 1,
      turnLatencyP50Ms: 240,
      turnLatencyP95Ms: 240,
    };
    await api.endSession({ clearTranscript: false, metrics });
    expect(requests.map(({ url }) => url)).toEqual([
      "/__test_api/models",
      "/__test_api/start",
      "/__test_api/submit",
      "/__test_api/request-end",
      "/__test_api/end",
    ]);
    expect(requests[4].url).toBe("/__test_api/end");
    expect(requests[4].init?.headers).toEqual({
      "content-type": "application/json",
    });
    expect(JSON.parse(String(requests[4].init?.body))).toEqual({
      clearTranscript: false,
      metrics,
    });
  });

  it("surfaces errors returned by the local test server", async () => {
    const api = createBrowserTestApi(
      async () =>
        Response.json({ error: "Piper service is unavailable" }, { status: 502 }),
    );

    await expect(api.listModels()).rejects.toThrow(
      "Piper service is unavailable",
    );
  });

  it("aborts the matching in-flight extraction from the browser test view", async () => {
    let requestSignal: AbortSignal | null | undefined;
    const api = createBrowserTestApi((_input, init) => {
      requestSignal = init?.signal;
      return new Promise((_, reject) => {
        requestSignal?.addEventListener(
          "abort",
          () => reject(requestSignal?.reason),
          { once: true },
        );
      });
    });
    const pending = api.extract(
      { text: "test posting", model: "local model" },
      "browser-request",
      () => undefined,
    );

    await expect(api.cancelExtraction("other-request")).resolves.toBe(false);
    expect(requestSignal?.aborted).toBe(false);
    await expect(api.cancelExtraction("browser-request")).resolves.toBe(true);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(requestSignal?.aborted).toBe(true);
  });

  it("carries the interview report back with the closing reply", async () => {
    const report = {
      role: "Backend engineer",
      level: "mid" as const,
      overall: 3.4,
      competencies: [
        {
          competencyId: "problem-solving",
          competencyName: "Problem solving",
          weight: 40,
          covered: true,
          answerCount: 1,
          verdict: {
            level: "4" as const,
            evidence: ["split the write path"],
            rationale: "Named real constraints.",
          },
          anchor: "Clear approach",
        },
        {
          competencyId: "system-design",
          competencyName: "System design",
          weight: 35,
          covered: false,
          answerCount: 0,
        },
      ],
      uncoveredMustCover: ["system-design"],
      summary: "Here is how the interview went.",
    };
    const api = createBrowserTestApi(async () =>
      Response.json({
        reply: "Here is how the interview went.",
        audioBase64: "CQgH",
        endAfterPlayback: true,
        report,
      }),
    );

    const closing = await api.requestEndConfirmation();

    expect(closing.endAfterPlayback).toBe(true);
    expect(closing.report).toEqual(report);
  });

  it("refuses a report the local test server shaped incorrectly", async () => {
    const api = createBrowserTestApi(async () =>
      Response.json({
        reply: "Here is how the interview went.",
        audioBase64: "CQgH",
        report: { overall: 3.4 },
      }),
    );

    await expect(api.requestEndConfirmation()).rejects.toThrow(
      "Local test server returned an invalid report",
    );
  });
});
