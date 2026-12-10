import test from 'node:test';
import assert from 'node:assert/strict';
import { createDuplexPreview } from './duplexPreview.ts';

function setup(overrides = {}) {
  let listener, options, resolveFrame;
  const output = [], clears = [], stops = [], closed = [];
  const api = {
    onDuplexEvent: callback => { listener = callback; return () => { listener = undefined; }; },
    startExperimentalDuplex: async () => ({ sessionId: 's', turnId: 0, version: 0, sampleRateHz: 8, frameSize: 2 }),
    duplexFrame: () => new Promise(resolve => { resolveFrame = resolve; }),
    duplexInterrupt: async () => ({ sessionId: 's', turnId: 0, version: 1 }),
    duplexResume: async () => ({ sessionId: 's', turnId: 0, version: 2 }),
    duplexClose: async id => { closed.push(id); return true; },
    ...overrides,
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

test('push playback needs no input callback and ACKs stale or expired chunks', async () => {
  const subscriptions = [], acks = [];
  let resolveInterrupt;
  const f = setup({
    duplexSubscribeOutput: async id => { subscriptions.push(id); return true; },
    duplexAckOutput: async (id, deliveryId) => { acks.push([id, deliveryId]); return true; },
    duplexInterrupt: () => new Promise(resolve => { resolveInterrupt = resolve; }),
  });
  const output = (deliveryId, version, expiresAtMs = Date.now() + 60000) => ({
    type: 'audio', sessionId: 's', turnId: 0, version, deliveryId, expiresAtMs,
    pcm: Float32Array.of(deliveryId, 0),
  });
  await f.preview.start('r', true);
  assert.deepEqual(subscriptions, ['s']);
  f.emit(output(1, 0));
  assert.deepEqual(f.output.map(frame => frame[0]), [1]);
  const changing = f.preview.interrupt();
  f.emit(output(2, 0));
  resolveInterrupt({ sessionId: 's', turnId: 0, version: 1 });
  await changing;
  f.emit(output(3, 0));
  f.emit(output(4, 1, Date.now() - 100));
  assert.deepEqual(f.output.map(frame => frame[0]), [1]);
  assert.deepEqual(acks, [['s', 1], ['s', 2], ['s', 3], ['s', 4]]);
  await f.preview.stop();
});

test('disconnect stops microphone and closes IPC session', async () => {
  const f = setup(); await f.preview.start('r', true);
  f.emit({ type: 'failure', sessionId: 's' });
  await f.preview.stop();
  assert.equal(f.stops.length, 1); assert.deepEqual(f.closed, ['s']);
});
