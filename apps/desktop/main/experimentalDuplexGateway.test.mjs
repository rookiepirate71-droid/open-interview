import test from 'node:test';
import assert from 'node:assert/strict';
import { createExperimentalDuplexGateway } from './experimentalDuplexGateway.ts';

function gateway(options = {}) {
  let opens = 0;
  const value = createExperimentalDuplexGateway({
    enabled: true, loadAsrFactory: async () => { throw new Error('missing'); },
    loadRubric: async () => null, sequentialActive: async () => false,
    createSession: () => { opens++; throw new Error('unexpected'); },
    createTransport: () => {}, openSocket: () => {}, serverUrl: 'ws://127.0.0.1:8081/ws',
    ...options,
  });
  return { value, opens: () => opens };
}

test('missing ASR fails before session, microphone or socket', async () => {
  const f = gateway();
  await assert.rejects(f.value.start({}, 'r1', true, () => {}), /ASR plugin is missing/);
  assert.equal(f.opens(), 0);
  assert.equal(f.value.isActive(), false);
});

test('disabled, no consent and concurrent sequential session fail closed', async () => {
  for (const config of [{ enabled: false }, { sequentialActive: async () => true }]) {
    const f = gateway(config);
    await assert.rejects(f.value.start({}, 'r1', true, () => {}));
    assert.equal(f.opens(), 0);
  }
  const f = gateway();
  await assert.rejects(f.value.start({}, 'r1', false, () => {}), /consent/);
  assert.equal(f.opens(), 0);
});

test('backlogged ASR fails closed and other owners cannot send audio', async () => {
  let signal;
  const owner = {}, events = [], closed = [];
  const fakeSession = {
    start: async () => ({ sessionId: 's', turnId: 0, version: 0, sampleRateHz: 8, frameSize: 2 }),
    sendFrame: () => {}, takeOutput: () => undefined, observePartial: () => {},
    interrupt: () => {}, resume: () => {}, close: () => closed.push(true),
  };
  const f = gateway({
    loadAsrFactory: async () => () => ({ onFrame: (_frame, value) => { signal = value; return new Promise(() => {}); }, close: () => {} }),
    createSession: () => fakeSession,
  });
  await f.value.start(owner, 'r1', true, (event) => events.push(event));
  assert.throws(() => f.value.frame({}, 's', Float32Array.of(0, 0)), /mismatched/);
  for (let i = 0; i < 32; i++) f.value.frame(owner, 's', Float32Array.of(0, 0));
  assert.throws(() => f.value.frame(owner, 's', Float32Array.of(0, 0)), /backlog/);
  assert.equal(signal.aborted, true);
  assert.equal(f.value.isActive(), false);
  assert.equal(closed.length, 1);
  assert.deepEqual(events, [{ type: 'failure', sessionId: 's' }]);
});

test('startup cancellation cannot start an obsolete owner', async () => {
  let reached;
  const loading = new Promise(resolve => { reached = resolve; });
  const owner = {};
  const f = gateway({ loadAsrFactory: () => { reached(); return new Promise(() => {}); } });
  const starting = f.value.start(owner, 'r1', true, () => {});
  await loading;
  assert.equal(f.value.close({}, undefined), false);
  assert.equal(f.value.close(owner, undefined), true);
  await assert.rejects(starting, /cancelled/);
  assert.equal(f.opens(), 0);
});

test('closing while ASR starts signals cancellation before the first audio frame', async () => {
  const entered = Promise.withResolvers();
  const owner = {};
  const f = gateway({
    createSession: () => ({
      start: async () => ({ sessionId: 's', turnId: 0, version: 0, sampleRateHz: 16000, frameSize: 320 }),
      close() {},
    }),
    loadAsrFactory: async () => (_format, signal) => {
      entered.resolve(signal);
      return new Promise(() => {});
    },
  });
  const start = f.value.start(owner, 'r1', true, () => {});
  const signal = await entered.promise;
  f.value.close(owner);
  await assert.rejects(start, /cancelled/);
  assert.equal(signal?.aborted, true);
});

test('late ASR initialization is closed after startup timeout', async () => {
  let release;
  const closed = [];
  const session = { start: async () => ({ sessionId: 's', turnId: 0, version: 0, sampleRateHz: 8, frameSize: 2 }), close: () => closed.push('session') };
  const f = gateway({ startupTimeoutMs: 5, createSession: () => session, loadAsrFactory: async () => () => new Promise(resolve => { release = resolve; }) });
  await assert.rejects(f.value.start({}, 'r1', true, () => {}), /timed out/);
  release({ onFrame: async () => [], close: () => closed.push('asr') });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(closed, ['session', 'asr']);
  assert.equal(f.value.isActive(), false);
});

test('a stalled ASR plugin load times out without opening a session', async () => {
  const f = gateway({ startupTimeoutMs: 5, loadAsrFactory: () => new Promise(() => {}) });
  await assert.rejects(f.value.start({}, 'r1', true, () => {}), /timed out/);
  assert.equal(f.value.isActive(), false);
  assert.equal(f.opens(), 0);
});

for (const action of ['interrupt', 'resume']) {
  test(`a cancelled ${action} cannot tear down a replacement session`, async () => {
    const owner = {};
    let counter = 0;
    const { value } = gateway({
      loadAsrFactory: async () => () => ({ onFrame: async () => [], close() {} }),
      createSession: () => ({
        start: async () => ({ sessionId: String(++counter), turnId: 0, version: 0, sampleRateHz: 8, frameSize: 2 }),
        interrupt() {}, resume() {}, close() {},
      }),
    });
    await value.start(owner, 'r1', true, () => {});
    const cancelled = assert.rejects(value[action](owner, '1'));
    assert.equal(value.close(owner, '1'), true);
    const next = value.start(owner, 'r2', true, () => {});
    await cancelled;
    assert.equal((await next).sessionId, '2');
    assert.equal(value.close(owner, '2'), true);
  });
}
