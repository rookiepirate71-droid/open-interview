import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { createExperimentalDuplexTransport } from './experimentalDuplexTransport.ts';

async function eventually(check) {
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    const value = check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for fake server');
}

test('external protocol over Node WebSocket and fake engine server', { timeout: 12000 }, async () => {
  const server = spawn(process.platform === 'win32' ? 'python' : 'python3', ['-u', 'test-fixtures/experimental-duplex-server.py'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let transport;
  try {
    const lines = createInterface({ input: server.stdout });
    const [port] = await Promise.race([
      once(lines, 'line'),
      once(server, 'exit').then(([code]) => { throw new Error(`fake server exited: ${code}`); }),
    ]);
    let ready = false;
    const failures = [], invalidations = [], acks = [], states = [], texts = [];
    transport = createExperimentalDuplexTransport({
      url: `ws://127.0.0.1:${port}/ws`, sessionId: 'local-session', turnId: 2, version: 10,
      openSocket: (url) => new WebSocket(url), onReady: () => { ready = true; },
      onFailure: (reason) => failures.push(reason), invalidatePlayback: () => invalidations.push(true),
      onContextAck: (ack) => acks.push(ack), onStateAck: (state) => states.push(state),
      onModelText: (text) => texts.push(text),
    });
    await eventually(() => ready || failures.length);
    assert.deepEqual(failures, []);
    const deadline = Date.now() / 1000 + 10;
    transport.publishContext({ sessionId: 'local-session', turnId: 2, version: 10, expiresAt: deadline, visibility: 'model', reference: 'Ask about a project' });
    await eventually(() => acks.some(a => a.status === 'accepted'));
    transport.sendFrame('local-session', Float32Array.of(0, 0, 0, 0));
    const first = await eventually(() => transport.takeOutput('local-session'));
    assert.deepEqual([...first.pcm], [1, 1, 1, 1]);
    await eventually(() => texts.length);
    assert.equal(texts[0].final, false);
    assert.equal(texts[0].turnId, 2);
    assert.deepEqual(acks.map(a => a.status), ['accepted', 'injected']);
    const beforePartial = invalidations.length;
    transport.observePartial('local-session', 2, 'still speaking');
    assert.equal(invalidations.length, beforePartial);
    transport.sendFrame('local-session', Float32Array.of(0, 0, 0, 0));
    const afterPartial = await eventually(() => transport.takeOutput('local-session'));
    assert.deepEqual([...afterPartial.pcm], [1, 1, 1, 1]);
    transport.advanceState('local-session', 2, 11);
    transport.sendFrame('local-session', Float32Array.of(0, 0, 0, 0));
    await eventually(() => states.some(s => s.version === 11));
    assert.equal(transport.takeOutput('local-session'), undefined);
    transport.advanceState('local-session', 3, 12);
    await eventually(() => states.some(s => s.version === 12));
    transport.publishContext({ sessionId: 'local-session', turnId: 3, version: 12, expiresAt: deadline, visibility: 'model', reference: 'Next question' });
    await eventually(() => acks.some(a => a.version === 12 && a.status === 'accepted'));
    transport.sendFrame('local-session', Float32Array.of(0, 0, 0, 0));
    const second = await eventually(() => transport.takeOutput('local-session'));
    assert.deepEqual([...second.pcm], [1, 1, 1, 1]);
    assert.deepEqual(failures, []);
  } finally {
    transport?.close();
    server.kill('SIGTERM');
  }
});
