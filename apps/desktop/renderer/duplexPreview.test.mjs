import test from 'node:test';
import assert from 'node:assert/strict';
import { createDuplexPreview } from './duplexPreview.ts';

function setup() {
  let listener, options, resolveFrame;
  const output = [], clears = [], stops = [], closed = [];
  const api = {
    onDuplexEvent: callback => { listener = callback; return () => { listener = undefined; }; },
    startExperimentalDuplex: async () => ({ sessionId: 's', turnId: 0, version: 0, sampleRateHz: 8, frameSize: 2 }),
    duplexFrame: () => new Promise(resolve => { resolveFrame = resolve; }),
    duplexInterrupt: async () => ({ sessionId: 's', turnId: 0, version: 1 }),
    duplexResume: async () => ({ sessionId: 's', turnId: 0, version: 2 }),
    duplexClose: async id => { closed.push(id); return true; },
  };
  const preview = createDuplexPreview({ api, onFailure: () => {}, startAudio: async value => {
    options = value;
    return { enqueueOutput: frame => output.push(frame), clearOutput: () => clears.push(true), stop: async () => { stops.push(true); } };
  } });
  return { preview, output, clears, stops, closed, options: () => options, resolve: value => resolveFrame(value), emit: value => listener(value) };
}

test('in-flight old audio is discarded on interruption', async () => {
  const f = setup(); await f.preview.start('r', true);
  const pending = f.options().onFrame(Float32Array.of(0, 0));
  await f.preview.interrupt();
  f.resolve({ sessionId: 's', turnId: 0, version: 0, pcm: Float32Array.of(1, 1), expiresAtMs: Date.now() + 1000 });
  await pending;
  assert.equal(f.output.length, 0); assert.ok(f.clears.length);
  await f.preview.stop(); assert.equal(f.stops.length, 1); assert.deepEqual(f.closed, ['s']);
});

test('a late error from a stopped device does not close a newer preview', async () => {
  const f = setup();
  await f.preview.start('r', true);
  const oldError = f.options().onError;
  await f.preview.stop();
  await f.preview.start('r', true);
  oldError(new Error('late device error'));
  assert.equal(f.stops.length, 1);
  assert.deepEqual(f.closed, ['s']);
  await f.preview.stop();
  assert.equal(f.stops.length, 2);
});

test('disconnect stops microphone and closes IPC session', async () => {
  const f = setup(); await f.preview.start('r', true);
  f.emit({ type: 'failure', sessionId: 's' });
  await f.preview.stop();
  assert.equal(f.stops.length, 1); assert.deepEqual(f.closed, ['s']);
});
