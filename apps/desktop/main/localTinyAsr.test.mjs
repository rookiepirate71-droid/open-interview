import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { loadDeveloperDuplexAsr } from './experimentalDuplexConfig.ts';

const plugin = fileURLToPath(new URL('../../../test-fixtures/local-tiny-asr.mjs', import.meta.url));
const create = await loadDeveloperDuplexAsr(plugin);

test('reject unsupported audio before starting a local worker', async () => {
  await assert.rejects(create({ sampleRateHz: 44100, frameSize: 882 }), /format/);
  await assert.rejects(create({ sampleRateHz: 16000, frameSize: 0 }), /format/);
});

test('a cancelled startup never loads Tiny', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(create({ sampleRateHz: 16000, frameSize: 320 }, controller.signal), { name: 'AbortError' });
});

test('local Tiny recognizes synthetic speech and releases the worker on abort', {
  skip: !process.env.OI_TEST_TINY_ASR && 'Requires locally cached Tiny, faster-whisper and FFmpeg with flite',
  timeout: 45000,
}, async t => {
  const sampleRateHz = 24000;
  const frameSize = 480;
  const { status, stdout } = spawnSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i',
    "flite=text='The quick brown fox jumps over the lazy dog. I saved my team two hours every week.':voice=slt",
    '-f', 'f32le', '-ar', String(sampleRateHz), '-ac', '1', 'pipe:1',
  ]);
  assert.equal(status, 0);
  const controller = new AbortController();
  const asr = await create({ sampleRateHz, frameSize }, controller.signal);
  t.after(() => asr.close());
  const quiet = new Float32Array(frameSize);
  const send = frame => asr.onFrame(frame, controller.signal);
  for (let i = 0; i < 60; i++) assert.deepEqual(await send(quiet), []);
  const pcm = new Float32Array(stdout.buffer, stdout.byteOffset, stdout.length / 4);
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
  // Check both ends of the utterance without relying on number formatting.
  const text = observations.map(o => o.text).join(' ');
  assert.match(text, /brown fox/i);
  assert.match(text, /hours every week/i);
  assert.ok(observations.every(o => o.kind === 'final'));
  controller.abort();
  await assert.rejects(send(quiet));
  await asr.close();
});
