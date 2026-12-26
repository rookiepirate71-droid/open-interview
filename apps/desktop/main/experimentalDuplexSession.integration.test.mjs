import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { createExperimentalDuplexSession } from './experimentalDuplexSession.ts';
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

test('approved session runs against server with fake engine and does not score', { timeout: 12000 }, async () => {
  const server = spawn(process.platform === 'win32' ? 'python' : 'python3', ['-u', 'test-fixtures/experimental-duplex-server.py'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let session;
  try {
    const [port] = await Promise.race([
      once(createInterface({ input: server.stdout }), 'line'),
      once(server, 'exit').then(([code]) => { throw new Error(`fake server exited: ${code}`); }),
    ]);
    const failures = [], clears = [], states = [], texts = [];
    session = createExperimentalDuplexSession({
      loadRubric: async () => ({ id: 'r', approved: true, rubric: { competencies: [{ questions: [{ text: 'Describe a project.' }], anchors: { 1: 'private note' } }] } }),
      createTransport: createExperimentalDuplexTransport, openSocket: (url) => new WebSocket(url),
      serverUrl: `ws://127.0.0.1:${port}/ws`, onFailure: (x) => failures.push(x), onClear: (x) => clears.push(x),
      onStateAck: (x) => states.push(x), onModelText: (x) => texts.push(x),
    });
    const started = await session.start('r');
    session.sendFrame(started.sessionId, Float32Array.of(0, 0, 0, 0));
    const output = await eventually(() => session.takeOutput(started.sessionId));
    assert.deepEqual([...output.pcm], [1, 1, 1, 1]);
    await eventually(() => texts.length);
    assert.equal(texts[0].final, false);
    const before = clears.length;
    session.observePartial(started.sessionId, 0, 0, 'still speaking');
    assert.equal(clears.length, before);
    session.sendFrame(started.sessionId, Float32Array.of(0, 0, 0, 0));
    assert.ok(await eventually(() => session.takeOutput(started.sessionId)));
    assert.throws(() => session.submitFinalAnswer(started.sessionId, 0, 1, 'answer'), /cannot be scored/);
    session.interrupt(started.sessionId);
    await eventually(() => states.some(s => s.version === 1));
    assert.equal(session.takeOutput(started.sessionId), undefined);
    assert.deepEqual(failures, []);
  } finally {
    session?.close();
    server.kill('SIGTERM');
  }
});
