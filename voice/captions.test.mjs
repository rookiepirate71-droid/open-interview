import assert from "node:assert/strict";
import test from "node:test";
import { captions } from "./captions.mjs";
import { syntheticSpeech } from "../test-fixtures/agent-audio.mjs";
import { setTimeout as delay } from "node:timers/promises";

test("offline backlog is bounded and fails separately from playback",async()=>{
  const events = [];
  let writes=0, closed=0;
  const controller = new AbortController();
  const worker = await captions(controller.signal,e=>events.push(e),async()=>({
    onFrame:async f=>{assert.equal(f[0],-.5);writes++;},close:()=>closed++,
  }));
  assert.throws(()=>worker.input(new Int16Array(42)));
  for (let i=0;i<200;i++) worker.input(new Int16Array(480).fill(-16384));
  worker.flush();
  assert.equal(writes,150);
  assert.equal(closed,1);
  assert.equal(events.length,1);
  assert.equal(events[0].event,"warning");
});

test("cached Tiny delivers the last utterance even after the microphone stops",{
  skip:!process.env.OI_TEST_TINY_ASR && "Enable with cached faster-whisper Tiny and FFmpeg flite",
  timeout:60000,
},async t=>{
  const controller = new AbortController();
  t.after(()=>controller.abort());
  const text = [];
  const worker = await captions(controller.signal,e=>text.push(e.text));
  const pcm = syntheticSpeech(24000);
  for (let i=0;i<pcm.length;i+=480) {
    const frame = new Int16Array(480);
    frame.set(pcm.subarray(i,i+480).map(v=>Math.min(32767,Math.max(-32768,v*32768))));
    worker.input(frame);
    await delay(20);
  }
  worker.flush();
  for (let i=0;i<160 && !/hours every week/i.test(text.join(" "));i++) await delay(100);
  assert.match(text.join(" "),/brown fox.*hours every week/i);
});
