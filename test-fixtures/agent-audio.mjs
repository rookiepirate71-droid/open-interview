// Send one synthetic utterance through the offline worker and the native live engine.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { createAsr } from './local-tiny-asr.mjs';

export function syntheticSpeech(sampleRateHz) {
  if (![16000, 24000, 48000].includes(sampleRateHz)) throw new Error('Unsupported sample rate');
  const { status, stdout } = spawnSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i',
    "flite=text='The quick brown fox jumps over the lazy dog. I saved my team two hours every week.':voice=slt",
    '-f', 'f32le', '-ar', String(sampleRateHz), '-ac', '1', 'pipe:1',
  ], { windowsHide: true, timeout: 10000, maxBuffer: 4 * 1024 * 1024 });
  assert.equal(status, 0, 'FFmpeg with flite is required');
  return new Float32Array(stdout.buffer, stdout.byteOffset, stdout.length / 4);
}

export async function recognizeFixture(asr, signal, frameSize, pcm) {
  const quiet = new Float32Array(frameSize);
  const send = frame => asr.onFrame(frame, signal);
  for (let i = 0; i < 60; i++) assert.deepEqual(await send(quiet), []);
  const observations = [];
  for (let offset = 0; offset < pcm.length; offset += frameSize) {
    const frame = new Float32Array(frameSize);
    frame.set(pcm.subarray(offset, offset + frameSize));
    observations.push(...await send(frame));
    await delay(20);
  }
  for (let i = 0; i < 350 && !/hours every week/i.test(observations.map(o => o.text).join(' ')); i++) {
    observations.push(...await send(quiet));
    await delay(20);
  }
  const text = observations.map(o => o.text).join(' ');
  assert.match(text, /brown fox/i);
  assert.match(text, /hours every week/i);
  assert.ok(observations.every(o => o.kind === 'final'));
  return text;
}

export function replayAnswer(exe, text) {
  const steps = [
    { op: 'click', key: 'start-live' },
    { op: 'speech', line: 'Ready|' },
    { op: 'speech', line: 'Begin|1|0' },
    { op: 'speech', line: 'Final|1|' + text },
    { op: 'expect', state: { live: true, answers: 1, scoring: false } },
    { op: 'click', key: 'toggle-session' },
    { op: 'tree' },
  ];
  const { status, stdout, error } = spawnSync(exe, ['--fixture-ram-mib', '16384'], {
    input: steps.map(step => JSON.stringify(step)).join('\n') + '\n',
    encoding: 'utf8', windowsHide: true, timeout: 20000,
  });
  if (error) throw error;
  assert.equal(status, 0, 'Native agent rejected the replay');
  const replies = stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(replies.length, steps.length);
  assert.ok(replies.every((r, i) => r.ok && r.n === i + 1));
  const review = replies.at(-1);
  assert.equal(review.state.active, false);
  assert.ok(review.tree.some(e => e.text === '1. ' + text), 'The review must contain the actual recognition result');
  const [probe] = replies[3].commands;
  assert.match(probe, /^1\|.+/);
  return probe;
}

if (import.meta.main) {
  const exe = process.env.OI_AGENT_EXE;
  if (!exe) throw new Error('Set OI_AGENT_EXE to a trusted local build of oi-agent.exe');
  const sampleRateHz = Number(process.argv[2] ?? 24000);
  const frameSize = sampleRateHz / 50;
  const pcm = syntheticSpeech(sampleRateHz);
  const controller = new AbortController();
  const worker = await createAsr({ sampleRateHz, frameSize }, controller.signal);
  let text;
  try {
    text = await recognizeFixture(worker, controller.signal, frameSize, pcm);
  } finally {
    controller.abort();
    await worker.close();
  }
  const probe = replayAnswer(exe, text);
  console.log(JSON.stringify({ sampleRateHz, speechFrames: Math.ceil(pcm.length / frameSize), text, probe }));
}
