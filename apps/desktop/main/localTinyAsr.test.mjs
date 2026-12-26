import assert from 'node:assert/strict';
import { recognizeFixture, syntheticSpeech } from '../../../test-fixtures/agent-audio.mjs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { loadDeveloperDuplexAsr } from './experimentalDuplexConfig.ts';

const plugin = fileURLToPath(new URL('../../../test-fixtures/local-tiny-asr.mjs', import.meta.url));
const create = await loadDeveloperDuplexAsr(plugin);

test('reject unsupported audio before starting a local worker', async () => {
  assert.throws(() => syntheticSpeech(44100), /Unsupported sample rate/);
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
  const pcm = syntheticSpeech(sampleRateHz);
  const controller = new AbortController();
  const asr = await create({ sampleRateHz, frameSize }, controller.signal);
  t.after(() => asr.close());
  await recognizeFixture(asr, controller.signal, frameSize, pcm);
  controller.abort();
  await assert.rejects(asr.onFrame(new Float32Array(frameSize), controller.signal));
  await asr.close();
});
