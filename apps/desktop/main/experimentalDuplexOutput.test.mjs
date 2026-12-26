import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createExperimentalDuplexGateway } from './experimentalDuplexGateway.ts';
import { createExperimentalDuplexSession } from './experimentalDuplexSession.ts';
import { createExperimentalDuplexTransport } from './experimentalDuplexTransport.ts';

const flush = () => new Promise(resolve => setImmediate(resolve));

class Socket {
  bufferedAmount = 0;
  listeners = {};
  frames = 0;
  closed = false;
  expiry = 0;
  version = 0;
  get id() { return { session_id: this.session, turn_id: 0, version: this.version }; }
  constructor() { queueMicrotask(() => this.emit({ type: 'ready', sample_rate: 8, frame_size: 2 })); }
  addEventListener(type, handler) { (this.listeners[type] ??= []).push(handler); }
  emit(message) { for (const listener of this.listeners.message ?? []) listener({ data: JSON.stringify(message) }); }
  close() { this.closed = true; }
  send(input) {
    if (typeof input !== 'string') { this.frames++; return; }
    const msg = JSON.parse(input);
    if (msg.type === 'start') {
      this.session = msg.session_id;
      queueMicrotask(() => {
        this.emit({ type: 'started', mode: 'external', ...this.id });
        this.emit({ type: 'clear', reason: 'start', ...this.id });
      });
    } else if (msg.type === 'context') {
      this.expiry = msg.expires_at;
      queueMicrotask(() => this.emit({ type: 'context_ack', status: 'accepted', frames: null, ...this.id }));
    } else if (msg.type === 'state') {
      this.version = msg.version;
      queueMicrotask(() => {
        this.emit({ type: 'clear', reason: 'state_changed', ...this.id });
        this.emit({ type: 'state_ack', status: 'accepted', ...this.id });
      });
    }
  }
  inject() { this.emit({ type: 'context_ack', status: 'injected', frames: 1, ...this.id }); }
  audio(value, identity = this.id) {
    const bytes = Buffer.alloc(8);
    bytes.writeFloatLE(value, 0);
    this.emit({ type: 'audio', ...identity, output_allowed: true, expires_at: this.expiry, pcm_f32le: bytes.toString('base64') });
  }
}

async function fixture(t, options = {}) {
  const owner = {}, events = [];
  let socket;
  let now = Date.now() / 1000;
  let failure;
  const failed = new Promise(resolve => { failure = resolve; });
  const gateway = createExperimentalDuplexGateway({
    enabled: true, serverUrl: 'ws://127.0.0.1:8081/ws', sequentialActive: async () => false,
    loadAsrFactory: async () => () => ({ onFrame: async () => [], close() {} }),
    loadRubric: async () => ({ id: 'r', approved: true, rubric: { competencies: [{ questions: [{ text: 'Question' }] }] } }),
    createSession: opts => createExperimentalDuplexSession({ ...opts, nowSeconds: () => now }),
    createTransport: createExperimentalDuplexTransport,
    openSocket: () => (socket = new Socket()), ...options,
  });
  const started = await gateway.start(owner, 'r', true, event => {
    events.push(event);
    if (event.type === 'failure') failure();
  });
  const sid = started.sessionId;
  t.after(() => gateway.close(owner, sid));
  return { gateway, owner, sid, socket, events, failed, advanceClock: () => { now += 61; },
    audio: () => events.filter(event => event.type === 'audio') };
}

test('server audio pushes without a second input request; one delivery awaits ACK', async t => {
  const f = await fixture(t);
  assert.throws(() => f.gateway.subscribeOutput({}, f.sid), /mismatched/);
  assert.equal(f.gateway.subscribeOutput(f.owner, f.sid), true);
  assert.equal(f.gateway.frame(f.owner, f.sid, new Float32Array(2)), null);
  assert.equal(f.audio().length, 0);
  await flush();
  f.socket.inject();
  f.socket.audio(0.25);
  f.socket.audio(-0.5);
  assert.equal(f.socket.frames, 1);
  assert.deepEqual(f.audio().map(event => event.pcm[0]), [0.25]);
  const [first] = f.audio();
  assert.throws(() => f.gateway.acknowledgeOutput({}, f.sid, first.deliveryId), /mismatched/);
  assert.equal(f.gateway.acknowledgeOutput(f.owner, f.sid, first.deliveryId + 1), false);
  assert.equal(f.gateway.acknowledgeOutput(f.owner, f.sid, first.deliveryId), true);
  assert.deepEqual(f.audio().map(event => event.pcm[0]), [0.25, -0.5]);
  assert.equal(f.socket.frames, 1);
});

test('pull fallback still returns exactly one queued frame', async t => {
  const f = await fixture(t);
  f.socket.inject();
  f.socket.audio(0.5);
  assert.equal(f.audio().length, 0);
  assert.equal(f.gateway.frame(f.owner, f.sid, new Float32Array(2)).pcm[0], 0.5);
  assert.equal(f.gateway.frame(f.owner, f.sid, new Float32Array(2)), null);
});

test('interrupt and expiry invalidate queued output without releasing delivery credit', async t => {
  const f = await fixture(t);
  f.gateway.subscribeOutput(f.owner, f.sid);
  f.socket.inject();
  const old = f.socket.id;
  f.socket.audio(0.25);
  f.socket.audio(0.5);
  await f.gateway.interrupt(f.owner, f.sid);
  f.socket.audio(0.75, old);
  await f.gateway.resume(f.owner, f.sid);
  f.socket.inject();
  f.socket.audio(-0.5);
  assert.equal(f.audio().length, 1);
  f.advanceClock();
  assert.equal(f.gateway.acknowledgeOutput(f.owner, f.sid, f.audio()[0].deliveryId), true);
  assert.equal(f.audio().length, 1);
  assert.equal(f.events.at(-1).type, 'clear');
  f.gateway.close(f.owner, f.sid);
  f.socket.audio(0.25);
  assert.equal(f.audio().length, 1);
});

test('missing delivery ack closes instead of accumulating IPC messages', { timeout: 1000 }, async t => {
  const f = await fixture(t, { outputAckTimeoutMs: 15 });
  f.gateway.subscribeOutput(f.owner, f.sid);
  f.socket.inject();
  f.socket.audio(0.25);
  f.socket.audio(0.5);
  await f.failed;
  assert.equal(f.socket.closed, true);
  assert.equal(f.gateway.isActive(), false);
  assert.equal(f.audio().length, 1);
});
