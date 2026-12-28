import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { loadDeveloperDuplexAsr } from './experimentalDuplexConfig.ts';

test('requires an explicit absolute plugin path', async () => {
  await assert.rejects(loadDeveloperDuplexAsr(undefined), /absolute path/);
  await assert.rejects(loadDeveloperDuplexAsr('relative.mjs'), /absolute path/);
});

test('loads a trusted local plugin with the expected factory', async () => {
  const factory = await loadDeveloperDuplexAsr(resolve('test-fixtures/experimental-duplex-asr.mjs'));
  const instance = factory({ sampleRateHz: 8, frameSize: 2 });
  assert.deepEqual(await instance.onFrame(Float32Array.of(0, 0), new AbortController().signal), []);
  await instance.close();
});
