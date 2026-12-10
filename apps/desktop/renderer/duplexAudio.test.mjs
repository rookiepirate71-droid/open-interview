import assert from 'node:assert/strict';
import { test } from 'node:test';
import { duplexWorkletName, duplexWorkletSource, startDuplexAudio } from './duplexAudio.ts';
import { createDuplexPreview } from './duplexPreview.ts';

let processorClass;
let pendingProcessorPort;
globalThis.AudioWorkletProcessor = class {
  constructor() { this.port = pendingProcessorPort; }
};
globalThis.registerProcessor = (name, klass) => {
  assert.equal(name, duplexWorkletName);
  processorClass = klass;
};
await import(`data:text/javascript,${encodeURIComponent(duplexWorkletSource)}`);

function makeDevice({ actualRate, sendFrame = () => {}, setting = true, supported = true,
  capability = [true, false], settingsError = false, trackCount = 1,
  onAcquire = () => {}, onResume = () => {}, onModule = () => {} } = {}) {
  const tracks = Array.from({ length: trackCount }, () => ({
    onended: null, stopCalls: 0, readyState: 'live', enabled: true, setting,
    stop() { this.stopCalls++; },
    getSettings() { if (settingsError) throw new Error('settings unavailable'); return { echoCancellation: this.setting }; },
    getCapabilities() { return { echoCancellation: capability }; },
  }));
  const stream = { getAudioTracks: () => tracks, getTracks: () => tracks };
  let requested;
  const getUserMedia = async (constraints) => { requested = constraints; await onAcquire(); return stream; };
  Object.defineProperty(globalThis, 'navigator', {
    value: { mediaDevices: { getUserMedia, getSupportedConstraints: () => ({ echoCancellation: supported }) } }, configurable: true,
  });
  let context;
  globalThis.AudioContext = class {
    constructor(options) {
      context = this;
      this.sampleRate = actualRate ?? options.sampleRate;
      globalThis.sampleRate = this.sampleRate;
      this.state = 'running';
      this.currentTime = 0;
      globalThis.currentTime = 0;
      this.destination = {};
      this.audioWorklet = { addModule: async () => onModule(tracks) };
      this.closeCalls = 0;
    }
    async resume() { await onResume(); }
    async close() { this.closeCalls++; this.state = 'closed'; }
    createMediaStreamSource(inputStream) {
      assert.equal(inputStream, stream);
      return { connect() {}, disconnect() {} };
    }
  };
  let node;
  globalThis.AudioWorkletNode = class {
    constructor() {
      node = this;
      const processorPort = { onmessage: null, postMessage(data) {
        queueMicrotask(() => node.port.onmessage?.({ data }));
      } };
      this.port = { onmessage: null, postMessage(data) {
        queueMicrotask(() => processorPort.onmessage?.({ data }));
      } };
      pendingProcessorPort = processorPort;
      this.processor = new processorClass();
      pendingProcessorPort = undefined;
      this.onprocessorerror = null;
    }
    connect() {}
    disconnect() { this.disconnected = true; }
    process(input, outputLength = input.length) {
      const output = new Float32Array(outputLength);
      globalThis.currentTime = context.currentTime;
      this.processor.process([[new Float32Array(input)]], [[output]]);
      context.currentTime += outputLength / context.sampleRate;
      return output;
    }
  };
  const frames = [];
  const errors = [];
  return {
    tracks, frames, errors,
    get requested() { return requested; },
    get context() { return context; },
    get node() { return node; },
    start(rate = 8, size = 4) {
      return startDuplexAudio({ sampleRateHz: rate, frameSize: size,
        onFrame: (frame) => { frames.push(frame); return sendFrame(frame); },
        onError: (error) => errors.push(error.message) });
    },
  };
}

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

for (const stage of ['onAcquire', 'onResume', 'onModule']) {
  test(`preview stop cancels pending ${stage} and prevents late setup`, { timeout: 1000 }, async () => {
    let notify, release;
    const entered = new Promise(resolve => { notify = resolve; });
    const pending = new Promise(resolve => { release = resolve; });
    const d = makeDevice({ [stage]: () => { notify(); return pending; } });
    const closed = [];
    const preview = createDuplexPreview({
      api: {
        onDuplexEvent: () => () => {},
        startExperimentalDuplex: async () => ({ sessionId: 's', turnId: 0, version: 0, sampleRateHz: 8, frameSize: 4 }),
        duplexClose: async id => { closed.push(id); return true; },
      },
      startAudio: startDuplexAudio, onFailure: assert.fail,
    });
    const starting = assert.rejects(preview.start('r', true), /abort/i);
    await entered;
    await preview.stop();
    await starting; // Must settle before the browser setup promise does.
    assert.deepEqual(closed, ['s']);
    assert.equal(d.tracks[0].stopCalls, stage === 'onAcquire' ? 0 : 1);
    assert.equal(d.context?.closeCalls, stage === 'onAcquire' ? undefined : 1);
    release();
    await flush();
    assert.equal(d.tracks[0].stopCalls, 1);
    assert.equal(d.node, undefined);
    assert.deepEqual(d.frames, []);
    await preview.stop();
    assert.deepEqual(closed, ['s']);
  });
}

for (const [label, options] of [
  ['disabled', { setting: false }],
  ['unknown', { setting: null }],
  ['unreadable', { settingsError: true }],
  ['unsupported', { supported: false }],
  ['contradictory capability', { capability: [false] }],
  ['remote-only', { setting: 'remote-only', capability: ['remote-only'] }],
  ['missing track', { trackCount: 0 }],
  ['multiple tracks', { trackCount: 2 }],
]) {
  test(`same-stream echo setting fails closed: ${label}`, async () => {
    const d = makeDevice(options);
    await assert.rejects(d.start(), /echo cancellation is disabled, unavailable, or unverified/i);
    assert.equal(d.requested.audio.echoCancellation, true);
    assert.ok(d.tracks.every((track) => track.stopCalls === 1));
    assert.equal(d.context, undefined);
    assert.equal(d.node, undefined);
    assert.equal(d.frames.length, 0);
  });
}

test('same-stream enabled setting permits startup with unknown optional capability', async () => {
  const d = makeDevice({ supported: null, capability: null });
  const audio = await d.start();
  assert.equal(d.requested.audio.echoCancellation, true);
  await audio.stop();
});

test('preview closes its session when the actual capture stream fails the guard', async () => {
  const d = makeDevice({ setting: false });
  const closed = [];
  const api = {
    onDuplexEvent: () => () => {},
    startExperimentalDuplex: async () => ({ sessionId: 's', turnId: 0, version: 0, sampleRateHz: 8, frameSize: 4 }),
    duplexClose: async (sessionId) => { closed.push(sessionId); },
  };
  const preview = createDuplexPreview({ api, startAudio: startDuplexAudio, onFailure: () => {} });
  await assert.rejects(preview.start('r', true), /echo cancellation/i);
  assert.equal(d.tracks[0].stopCalls, 1);
  assert.deepEqual(closed, ['s']);
});

test('preview closes its session when the live capture setting is lost', async () => {
  const d = makeDevice();
  const closed = [], failures = [];
  const api = {
    onDuplexEvent: () => () => {},
    startExperimentalDuplex: async () => ({ sessionId: 's', turnId: 0, version: 0, sampleRateHz: 8, frameSize: 4 }),
    duplexClose: async (sessionId) => { closed.push(sessionId); },
  };
  const preview = createDuplexPreview({ api, startAudio: startDuplexAudio, onFailure: (message) => failures.push(message) });
  await preview.start('r', true);
  d.tracks[0].setting = false;
  d.node.process([0, 0, 0, 0]);
  await flush();
  await preview.stop();
  assert.equal(d.tracks[0].stopCalls, 1);
  assert.equal(d.node.disconnected, true);
  assert.deepEqual(closed, ['s']);
  assert.equal(failures.length, 1);
});

test('setting loss while the worklet loads cleans up initialized resources', async () => {
  const d = makeDevice({ onModule: (tracks) => { tracks[0].setting = false; } });
  await assert.rejects(d.start(), /echo cancellation/i);
  assert.equal(d.tracks[0].stopCalls, 1);
  assert.equal(d.context.closeCalls, 1);
  assert.equal(d.node.disconnected, true);
  assert.equal(d.frames.length, 0);
});

test('losing the echo setting stops the device before forwarding another frame', async () => {
  const d = makeDevice();
  const audio = await d.start();
  audio.enqueueOutput(new Float32Array([1, 2, 3, 4]), Date.now() + 60_000);
  await flush();
  d.tracks[0].setting = false;
  d.node.process([0.1, 0.2, 0.3, 0.4]);
  await flush();
  assert.match(d.errors[0], /echo cancellation/i);
  assert.equal(d.frames.length, 0);
  assert.equal(d.tracks[0].stopCalls, 1);
  assert.equal(d.node.disconnected, true);
  assert.equal(d.context.closeCalls, 1);
  await audio.stop();
});

test('setting loss blocks queued frames after a pending send resolves', async () => {
  let release;
  const d = makeDevice({ sendFrame: () => new Promise((resolve) => { release = resolve; }) });
  const audio = await d.start();
  d.node.process([0, 0, 0, 0]);
  await flush();
  d.node.process([0, 0, 0, 0]);
  await flush();
  assert.equal(d.frames.length, 1);
  d.tracks[0].setting = false;
  release();
  await flush();
  assert.match(d.errors[0], /echo cancellation/i);
  assert.equal(d.frames.length, 1);
  assert.equal(d.tracks[0].stopCalls, 1);
  await audio.stop();
});

test('removing the checked track still stops that track and the device', async () => {
  const d = makeDevice();
  const audio = await d.start();
  const removed = d.tracks.shift();
  assert.throws(() => audio.enqueueOutput(new Float32Array(4), Date.now() + 60_000), /echo cancellation/i);
  assert.equal(removed.stopCalls, 1);
  assert.equal(d.node.disconnected, true);
  await audio.stop();
});

test('losing the echo setting refuses new playback and stops capture', async () => {
  const d = makeDevice();
  const audio = await d.start();
  d.tracks[0].setting = false;
  assert.throws(() => audio.enqueueOutput(new Float32Array(4), Date.now() + 60_000), /echo cancellation/i);
  assert.match(d.errors[0], /echo cancellation/i);
  assert.equal(d.tracks[0].stopCalls, 1);
  assert.equal(d.node.disconnected, true);
  await audio.stop();
});

test('capture continues while output plays and sends exact mono frames', async () => {
  const d = makeDevice();
  const audio = await d.start();
  audio.enqueueOutput(new Float32Array([1, 2, 3, 4]), Date.now() + 60_000);
  await flush();
  assert.deepEqual([...d.node.process([0.1, 0.2])], [1, 2]);
  await flush();
  assert.deepEqual([...d.node.process([0.3, 0.4])], [3, 4]);
  await flush();
  assert.equal(d.frames.length, 1);
  assert.deepEqual([...d.frames[0]].map((n) => Math.round(n * 10)), [1, 2, 3, 4]);
  await audio.stop();
  assert.equal(d.tracks[0].stopCalls, 1);
  assert.equal(d.context.closeCalls, 1);
  assert.equal(d.node.disconnected, true);
});

test('clear cancels queued output and coalesces clear messages', async () => {
  const d = makeDevice();
  const audio = await d.start();
  audio.enqueueOutput(new Float32Array([1, 2, 3, 4]), Date.now() + 60_000);
  audio.clearOutput();
  audio.clearOutput();
  // Output submitted before the audio thread acknowledges clear is dropped.
  audio.enqueueOutput(new Float32Array([5, 6, 7, 8]), Date.now() + 60_000);
  await flush();
  assert.deepEqual([...d.node.process([0, 0, 0, 0])], [0, 0, 0, 0]);
  audio.enqueueOutput(new Float32Array([5, 6, 7, 8]), Date.now() + 60_000);
  await flush();
  assert.deepEqual([...d.node.process([0, 0, 0, 0])], [5, 6, 7, 8]);
  await audio.stop();
});

test('audio worklet enforces deadline inside an output block', async () => {
  const d = makeDevice();
  const audio = await d.start(1000, 4);
  const realNow = Date.now;
  try {
    Date.now = () => 10_000;
    audio.enqueueOutput(new Float32Array([1, 2, 3, 4]), 10_002);
    await flush();
    assert.deepEqual([...d.node.process([0, 0, 0, 0])], [1, 2, 0, 0]);
  } finally {
    Date.now = realNow;
    await audio.stop();
  }
});

test('audio deadline cannot extend after a wall-clock rollback', async () => {
  const d = makeDevice();
  const audio = await d.start(1000, 4);
  const realNow = Date.now;
  try {
    Date.now = () => 10_000;
    audio.enqueueOutput(new Float32Array([1, 2, 3, 4]), 10_002);
    await flush();
    Date.now = () => 9_000;
    d.context.currentTime = 0.002;
    assert.deepEqual([...d.node.process([0, 0, 0, 0])], [0, 0, 0, 0]);
  } finally {
    Date.now = realNow;
    await audio.stop();
  }
});

test('output overflow stops device and reports a failure', async () => {
  const d = makeDevice();
  const audio = await d.start();
  for (let i = 0; i < 4; i++) audio.enqueueOutput(new Float32Array(4), Date.now() + 60_000);
  assert.throws(() => audio.enqueueOutput(new Float32Array(4), Date.now() + 60_000), /overflow/);
  assert.equal(d.errors.length, 1);
  assert.equal(d.tracks[0].stopCalls, 1);
  assert.equal(d.context.closeCalls, 1);
  await audio.stop();
});

test('blocked input transport is bounded and stops capture on overflow', async () => {
  const d = makeDevice({ sendFrame: () => new Promise(() => {}) });
  const audio = await d.start(4, 4);
  d.node.process([0, 0, 0, 0]);
  await flush();
  d.node.process([0, 0, 0, 0]);
  await flush();
  d.node.process([0, 0, 0, 0]);
  await flush();
  assert.match(d.errors[0], /capture queue overflow/i);
  assert.equal(d.tracks[0].stopCalls, 1);
  await audio.stop();
});

test('a rejected input transport stops both streams', async () => {
  const d = makeDevice({ sendFrame: () => Promise.reject(new Error('IPC closed')) });
  const audio = await d.start();
  d.node.process([0, 0, 0, 0]);
  await flush();
  assert.match(d.errors[0], /input transport failed/i);
  assert.equal(d.tracks[0].stopCalls, 1);
  assert.equal(d.node.disconnected, true);
  await audio.stop();
});

test('worklet capture backlog fails closed when renderer does not acknowledge', async () => {
  const d = makeDevice();
  const audio = await d.start(1000, 4);
  for (let i = 0; i < 33; i++) d.node.process([0]);
  await flush();
  assert.match(d.errors[0], /worklet capture failed or overflowed/i);
  assert.equal(d.tracks[0].stopCalls, 1);
  await audio.stop();
});

test('silent input stall stops the microphone and playback', async () => {
  const originalInterval = globalThis.setInterval;
  const originalClear = globalThis.clearInterval;
  const originalPerformance = Object.getOwnPropertyDescriptor(globalThis, 'performance');
  let tick = 0;
  let check;
  globalThis.setInterval = (callback) => { check = callback; return 99; };
  globalThis.clearInterval = () => {};
  Object.defineProperty(globalThis, 'performance', { value: { now: () => tick }, configurable: true });
  try {
    const d = makeDevice();
    const audio = await d.start();
    tick = 3000;
    check();
    assert.match(d.errors[0], /input stalled/i);
    assert.equal(d.tracks[0].stopCalls, 1);
    assert.equal(d.node.disconnected, true);
    await audio.stop();
  } finally {
    globalThis.setInterval = originalInterval;
    globalThis.clearInterval = originalClear;
    Object.defineProperty(globalThis, 'performance', originalPerformance);
  }
});

test('device faults stop audio and format mismatch cleans up', async () => {
  const d = makeDevice();
  const audio = await d.start();
  d.tracks[0].onended();
  assert.match(d.errors[0], /microphone disconnected/i);
  assert.equal(d.tracks[0].stopCalls, 1);
  await audio.stop();
  const mismatch = makeDevice({ actualRate: 48_000 });
  await assert.rejects(mismatch.start(24_000, 4), /format or AudioWorklet/);
  assert.equal(mismatch.tracks[0].stopCalls, 1);
  assert.equal(mismatch.context.closeCalls, 1);
});
