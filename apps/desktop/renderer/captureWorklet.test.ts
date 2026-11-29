import { describe, expect, it } from "vitest";
import {
  captureWorkletBlobUrl,
  captureWorkletName,
  captureWorkletSource,
} from "./captureWorklet";

describe("captureWorklet", () => {
  it("registers the named processor and forwards a copied block", () => {
    expect(captureWorkletSource).toContain(
      `registerProcessor("${captureWorkletName}"`,
    );
    expect(captureWorkletSource).toContain("postMessage(copy.buffer");
    expect(captureWorkletSource).toContain("copy.set(channel)");
  });

  it("creates a blob URL for the worklet module", () => {
    expect(captureWorkletBlobUrl()).toMatch(/^blob:/);
  });
});
