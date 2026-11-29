import { localDefaults } from "./ollamaChat";
import { localBaseUrl } from "./localTransport";

export type BenchmarkResult = {
  reachable: boolean;
  model: string;
  firstTokenMs?: number;
  totalMs: number;
  bytes: number;
  message: string;
};

/**
 * A tiny local-model round trip. It reports time to the first streamed chunk
 * and total time, so the setup screen can show a measured verdict instead of a
 * guess. It never downloads or changes a model.
 */
export async function benchmarkOllama({
  model,
  baseUrl = localDefaults.ollamaUrl,
  fetcher = fetch,
  timeoutMs = 30_000,
}: {
  model: string;
  baseUrl?: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}): Promise<BenchmarkResult> {
  const started = performance.now();
  try {
    const response = await fetcher(new URL("api/generate", localBaseUrl(baseUrl, "Ollama")), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model,
        prompt: "Reply with the single word OK.",
        stream: true,
        options: { num_predict: 8 },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      return {
        reachable: false,
        model,
        totalMs: performance.now() - started,
        bytes: 0,
        message: `Ollama returned HTTP ${response.status}`,
      };
    }

    let firstTokenMs: number | undefined;
    let bytes = 0;
    if (response.body) {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (firstTokenMs === undefined) {
          firstTokenMs = performance.now() - started;
        }
        bytes += value.byteLength;
      }
    } else {
      const buffer = await response.arrayBuffer();
      firstTokenMs = performance.now() - started;
      bytes = buffer.byteLength;
    }

    return {
      reachable: true,
      model,
      ...(firstTokenMs !== undefined ? { firstTokenMs } : {}),
      totalMs: performance.now() - started,
      bytes,
      message: "Local model answered.",
    };
  } catch (error) {
    return {
      reachable: false,
      model,
      totalMs: performance.now() - started,
      bytes: 0,
      message:
        error instanceof Error
          ? error.message
          : "The local model did not answer.",
    };
  }
}
