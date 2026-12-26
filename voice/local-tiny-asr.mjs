// Explicit opt-in only. Never pass cloud credentials to the offline recognizer.
import { spawn } from 'node:child_process';
import { endianness } from 'node:os';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export async function createAsr({ sampleRateHz, frameSize, onResult }, signal) {
  signal?.throwIfAborted();
  if (![16000, 24000, 48000].includes(sampleRateHz) || endianness() !== 'LE' ||
      !Number.isSafeInteger(frameSize) || frameSize < 1 || frameSize > 12000) {
    throw new Error('Unsupported Tiny audio format');
  }

  const script = fileURLToPath(new URL('local_tiny_asr.py', import.meta.url));
  const env = { HF_HUB_OFFLINE: '1', OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '2' };
  for (const name of ['PATH', 'SystemRoot', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP',
    'TMP', 'LANG', 'HF_HOME', 'HF_HUB_CACHE', 'XDG_CACHE_HOME', 'VIRTUAL_ENV']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  const child = spawn(process.platform === 'win32' ? 'python' : 'python3',
    ['-I', '-u', script, String(sampleRateHz)], {
      stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
      env,
    });
  const startup = Promise.withResolvers();
  const output = createInterface({ input: child.stdout });
  const pending = [];
  let closed = false;
  const timer = setTimeout(close, 30000);
  signal?.addEventListener('abort', close, { once: true });
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', close);
    pending.length = 0;
    output.close();
    child.stdin.destroy();
    child.kill();
    startup.reject(new Error('Local Tiny worker unavailable. Check the Python environment and cached model.'));
  }
  child.on('error', close);
  child.on('exit', close);
  child.stdin.on('error', close);
  child.stdout.on('error', close);
  output.on('line', line => {
    if (closed) return;
    if (line === 'ready') {
      clearTimeout(timer);
      startup.resolve();
      return;
    }
    let text;
    try { text = JSON.parse(line); } catch { return close(); }
    if (typeof text !== 'string' || text.length > 8000 || pending.length >= 16) return close();
    if (onResult) onResult(text);
    else pending.push({ kind: 'final', text });
  });
  await startup.promise;
  return {
    async onFrame(frame, abort) {
      if (!signal) {
        signal = abort;
        signal.addEventListener('abort', close, { once: true });
      }
      if (closed || signal !== abort || abort.aborted || !(frame instanceof Float32Array) ||
          frame.length !== frameSize || !frame.every(Number.isFinite)) {
        close();
        throw new Error('Tiny worker stopped or received invalid audio');
      }
      // Acknowledge the pipe write, never wait on inference in the capture path.
      await new Promise((resolve, reject) => {
        child.stdin.write(Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength),
          error => error ? reject(error) : resolve());
      });
      if (closed) throw new Error('Tiny worker stopped');
      return pending.splice(0);
    },
    close,
  };
}
