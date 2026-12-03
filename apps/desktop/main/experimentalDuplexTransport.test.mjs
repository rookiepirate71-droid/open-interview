import test from 'node:test';
import assert from 'node:assert/strict';
import { createExperimentalDuplexTransport } from './experimentalDuplexTransport.ts';

class FakeSocket {
  bufferedAmount = 0;
  sent = [];
  listeners = {};
  closed = false;
  addEventListener(type, handler) { (this.listeners[type] ??= []).push(handler); }
  send(data) { this.sent.push(data); }
  close() { this.closed = true; }
  emit(type, data) { for (const handler of this.listeners[type] ?? []) handler({ data }); }
  message(object) { this.emit('message', JSON.stringify(object)); }
}
const id = (turn = 5, version = 10) => ({ session_id: 's', turn_id: turn, version });
const publicContext = (expiresAt = 200) => ({ sessionId: 's', turnId: 5, version: 10, expiresAt, visibility: 'model', reference: 'Ask about a project' });
function setup(overrides = {}) {
  const socket = new FakeSocket(), invalidations = [], failures = [], formats = [], acks = [], texts = [], partials = [];
  let time = 100;
  const transport = createExperimentalDuplexTransport({
    url: 'ws://127.0.0.1:8081/ws', sessionId: 's', turnId: 5, version: 10,
    openSocket: () => socket, invalidatePlayback: () => invalidations.push(true),
    onFailure: (reason) => failures.push(reason), onReady: (format) => formats.push(format),
    onContextAck: (ack) => acks.push(ack), onModelText: (value) => texts.push(value),
    onPartialObservation: (value) => partials.push(value), nowSeconds: () => time,
    ...overrides,
  });
  return { socket, transport, invalidations, failures, formats, acks, texts, partials, setTime(value) { time = value; } };
}
function start(socket) {
  socket.message({ type: 'ready', sample_rate: 8, frame_size: 2 });
  socket.message({ type: 'started', mode: 'external', ...id() });
  socket.message({ type: 'clear', ...id(), reason: 'start' });
}
function inject(fixture, expiresAt = 200) {
  fixture.transport.publishContext(publicContext(expiresAt));
  fixture.socket.message({ type: 'context_ack', ...id(), status: 'accepted', frames: null });
  fixture.socket.message({ type: 'context_ack', ...id(), status: 'injected', frames: 1 });
}
function audio(turn = 5, version = 10, expiresAt = 200, a = 0.25, b = -0.5) {
  const bytes = Buffer.alloc(8);
  bytes.writeFloatLE(a, 0); bytes.writeFloatLE(b, 4);
  return { type: 'audio', ...id(turn, version), expires_at: expiresAt, output_allowed: true, pcm_f32le: bytes.toString('base64') };
}

test('external handshake preserves caller identity and encodes frames', () => {
  const f = setup(); start(f.socket);
  assert.deepEqual(f.formats, [{ sampleRate: 8, frameSize: 2 }]);
  assert.deepEqual(JSON.parse(f.socket.sent[0]), { type: 'start', mode: 'external', ...id() });
  f.transport.sendFrame('s', Float32Array.of(0.125, -0.25));
  assert.deepEqual(Buffer.from(f.socket.sent[1]), Buffer.from([0, 0, 0, 62, 0, 0, 128, 190]));
  f.socket.message(audio());
  assert.equal(f.transport.takeOutput('s'), undefined);
  inject(f);
  assert.deepEqual(JSON.parse(f.socket.sent[2]), { type: 'context', ...id(), expires_at: 200, visibility: 'model', reference: 'Ask about a project' });
  f.socket.message(audio());
  const output = f.transport.takeOutput('s');
  assert.deepEqual({ sessionId: output.sessionId, turnId: output.turnId, version: output.version, expiresAt: output.expiresAt }, { sessionId: 's', turnId: 5, version: 10, expiresAt: 200 });
  assert.deepEqual([...output.pcm], [0.25, -0.5]);
  assert.deepEqual(f.acks.map(a => a.status), ['accepted', 'injected']);
  f.transport.close();
});

test('partials do not send, mute, or clear playback; model text is non-final', () => {
  const f = setup(); start(f.socket); inject(f);
  f.socket.message(audio());
  const invalidations = f.invalidations.length, sends = f.socket.sent.length;
  f.transport.observePartial('s', 5, 'candidate is still speaking');
  assert.equal(f.invalidations.length, invalidations);
  assert.equal(f.socket.sent.length, sends);
  assert.deepEqual([...f.transport.takeOutput('s').pcm], [0.25, -0.5]);
  assert.equal(f.partials[0].text, 'candidate is still speaking');
  f.socket.message({ type: 'model_text', ...id(), expires_at: 200, text: 'estimate', final: false });
  assert.deepEqual(f.texts[0], { sessionId: 's', turnId: 5, version: 10, expiresAt: 200, text: 'estimate', final: false });
  f.transport.close();
});

test('explicit interrupt clears audio immediately, ignores stale frames, keeps microphone live', () => {
  const f = setup(); start(f.socket); inject(f); f.socket.message(audio());
  const before = f.invalidations.length;
  f.transport.advanceState('s', 5, 11);
  assert.equal(f.invalidations.length, before + 1);
  assert.equal(f.transport.takeOutput('s'), undefined);
  f.transport.sendFrame('s', Float32Array.of(0, 0));
  f.socket.message(audio());
  f.socket.message({ type: 'clear', ...id(5, 11), reason: 'state_changed' });
  f.socket.message({ type: 'state_ack', ...id(5, 11), status: 'accepted' });
  assert.equal(f.transport.takeOutput('s'), undefined);
  assert.deepEqual(f.failures, []);
  f.transport.close();
});

test('expired context clears playback locally and late acks cannot revive it', () => {
  const f = setup(); start(f.socket); inject(f); f.socket.message(audio());
  const before = f.invalidations.length;
  f.setTime(200);
  assert.equal(f.transport.takeOutput('s'), undefined);
  assert.equal(f.invalidations.length, before + 1);
  f.socket.message(audio());
  f.socket.message({ type: 'model_text', ...id(), expires_at: 200, text: 'late', final: false });
  assert.equal(f.texts.length, 0);
  assert.deepEqual(f.failures, []);
  f.transport.close();
  const g = setup(); start(g.socket); g.transport.publishContext(publicContext(101));
  g.setTime(101); assert.equal(g.transport.takeOutput('s'), undefined);
  g.socket.message({ type: 'context_ack', ...id(), status: 'accepted', frames: null });
  g.socket.message({ type: 'context_ack', ...id(), status: 'injected', frames: 1 });
  g.socket.message(audio(5, 10, 101));
  assert.equal(g.transport.takeOutput('s'), undefined);
  assert.deepEqual(g.failures, []);
  g.transport.close();
});

test('server expiry acknowledgement arriving before clear also invalidates', () => {
  const f = setup(); start(f.socket); inject(f); f.socket.message(audio());
  f.socket.message({ type: 'context_ack', ...id(), status: 'expired', frames: null });
  assert.equal(f.transport.takeOutput('s'), undefined);
  f.socket.message({ type: 'clear', ...id(), reason: 'expired' });
  assert.deepEqual(f.failures, []);
  f.transport.close();
});

test('rejects private, extra, stale, expired or duplicate contexts locally', () => {
  const f = setup(); start(f.socket);
  for (const value of [
    { ...publicContext(), visibility: 'private' }, { ...publicContext(), evaluation_notes: 'secret' },
    { ...publicContext(), version: 9 }, { ...publicContext(), expiresAt: 100 },
  ]) assert.throws(() => f.transport.publishContext(value));
  assert.equal(f.socket.sent.length, 1);
  f.transport.publishContext(publicContext());
  assert.throws(() => f.transport.publishContext(publicContext()));
  f.transport.close();
});

test('mismatched identities, failed injection, bad acknowledgements and disconnect fail closed', () => {
  for (const failure of ['identity', 'injection', 'ack', 'close']) {
    const f = setup(); start(f.socket);
    if (failure === 'identity') f.socket.message({ ...audio(), session_id: 'other' });
    if (failure === 'injection') {
      f.transport.publishContext(publicContext());
      f.socket.message({ type: 'context_ack', ...id(), status: 'accepted', frames: null });
      f.socket.message({ type: 'context_ack', ...id(), status: 'injection_failed', frames: null });
    }
    if (failure === 'ack') {
      f.transport.advanceState('s', 5, 11);
      f.socket.message({ type: 'state_ack', ...id(5, 11), status: 'accepted' });
    }
    if (failure === 'close') f.socket.emit('close');
    assert.ok(f.socket.closed); assert.equal(f.failures.length, 1);
    assert.throws(() => f.transport.takeOutput('s'));
  }
});

test('bounded send and playback reject malformed or non-finite audio', () => {
  for (const failure of ['send', 'output', 'nan', 'encoding']) {
    const f = setup(); start(f.socket); inject(f);
    if (failure === 'send') {
      f.socket.bufferedAmount = 65535;
      assert.throws(() => f.transport.sendFrame('s', Float32Array.of(0, 0)));
    } else if (failure === 'output') {
      for (let i = 0; i < 9; i++) f.socket.message(audio());
    } else if (failure === 'nan') f.socket.message(audio(5, 10, 200, NaN));
    else f.socket.message({ ...audio(), pcm_f32le: '!!!' });
    assert.ok(f.socket.closed); assert.equal(f.failures.length, 1);
  }
});

test('enforces state monotonicity and only accepts loopback endpoints', () => {
  const f = setup(); start(f.socket);
  assert.throws(() => f.transport.sendFrame('other', Float32Array.of(0, 0)));
  assert.throws(() => f.transport.observePartial('s', 4, 'x'));
  assert.throws(() => f.transport.advanceState('s', 6, 10));
  f.transport.advanceState('s', 6, 12);
  assert.throws(() => f.transport.advanceState('s', 7, 13));
  f.transport.close();
  for (const url of ['ws://example.com/ws', 'wss://localhost/ws', 'ws://user@localhost/ws', 'ws://localhost/ws?token=x']) assert.throws(() => setup({ url }));
});

test('state acknowledgement timeout fails closed', async () => {
  const f = setup({ ackTimeoutMs: 5 }); start(f.socket);
  f.transport.advanceState('s', 5, 11);
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(f.failures.length, 1); assert.ok(f.socket.closed);
});

test('expiry timer cancels scheduled playback even without incoming messages', async () => {
  const f = setup({ nowSeconds: () => Date.now() / 1000 }); start(f.socket);
  const deadline = Date.now() / 1000 + 0.04;
  inject(f, deadline); f.socket.message(audio(5, 10, deadline));
  const before = f.invalidations.length;
  await new Promise((resolve) => setTimeout(resolve, 90));
  assert.equal(f.invalidations.length, before + 1);
  assert.equal(f.transport.takeOutput('s'), undefined);
  f.transport.close();
});
