import { describe, expect, it } from "vitest";
import { benchmarkOllama } from "./benchmark";

describe("benchmarkOllama", () => {
  it("measures the first chunk and the total", async () => {
    const result = await benchmarkOllama({
      model: "llama3.2",
      fetcher: async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"response":"OK"}'));
              controller.close();
            },
          }),
          { status: 200 },
        ),
    });

    expect(result).toMatchObject({ reachable: true, model: "llama3.2" });
    expect(result.firstTokenMs).toBeTypeOf("number");
    expect(result.totalMs).toBeGreaterThanOrEqual(result.firstTokenMs ?? 0);
    expect(result.bytes).toBeGreaterThan(0);
  });

  it("reports an HTTP failure without throwing", async () => {
    const result = await benchmarkOllama({
      model: "missing",
      fetcher: async () => new Response("no", { status: 404 }),
    });

    expect(result.reachable).toBe(false);
    expect(result.message).toContain("404");
  });

  it("reports an unreachable service without throwing", async () => {
    const result = await benchmarkOllama({
      model: "llama3.2",
      fetcher: async () => {
        throw new Error("connect ECONNREFUSED");
      },
    });

    expect(result.reachable).toBe(false);
    expect(result.message).toContain("ECONNREFUSED");
  });
});
