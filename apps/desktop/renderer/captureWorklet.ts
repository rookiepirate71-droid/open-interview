/**
 * The worklet source is generated as a Blob so it ships inside the renderer
 * bundle and does not need a second build entry. It forwards each input block
 * to the main thread; all voice-activity decisions stay in `voiceActivity.ts`.
 */
export const captureWorkletName = "open-interview-capture";

export const captureWorkletSource = `
class OpenInterviewCapture extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel && channel.length > 0) {
      const copy = new Float32Array(channel.length);
      copy.set(channel);
      this.port.postMessage(copy.buffer, [copy.buffer]);
    }
    return true;
  }
}
registerProcessor("${captureWorkletName}", OpenInterviewCapture);
`;

export function captureWorkletBlobUrl(): string {
  return URL.createObjectURL(
    new Blob([captureWorkletSource], { type: "text/javascript" }),
  );
}
