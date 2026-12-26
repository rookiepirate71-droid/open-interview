import { FRAME, RATE } from "../site/src/voice/timing.js";
import { createAsr } from "./local-tiny-asr.mjs";

// Feed the optional English captioner independently of the cloud audio path.
export async function captions(signal, emit, open = createAsr) {
  const asr = await open({
    sampleRateHz:RATE, frameSize:FRAME,
    onResult:text => { if (!signal.aborted) emit({event:"local-caption",text}); },
  }, signal);
  let backlog = 0;
  let stopped = false;
  function fail() {
    if (stopped || signal.aborted) return;
    stopped = true;
    asr.close();
    emit({event:"warning",message:"Local captions stopped. Voice is still available."});
  }
  function push(samples) {
    if (stopped || signal.aborted) return;
    if (++backlog > 150) return fail();
    asr.onFrame(samples,signal).catch(fail).finally(() => backlog--);
  }
  return {
    input(pcm) {
      if (pcm.length !== FRAME) throw Error("Captioning needs 20 ms frames");
      push(Float32Array.from(pcm, s => s / 32768));
    },
    flush() {
      // The local VAD finishes on two quiet 320 ms blocks plus a possible partial block.
      const silence = new Float32Array(FRAME);
      for (let i=0;i<48;i++) push(silence);
    },
  };
}
