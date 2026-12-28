// Run against the desktop with --agent or the console example.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const exe = process.env.OI_DESKTOP_EXE || process.env.OI_AGENT_EXE ||
  fileURLToPath(new URL('../../../target/debug/examples/oi-agent.exe', import.meta.url));

async function run(t, ram, scenario, expectedExit = 0) {
  const args = ['--fixture-ram-mib', String(ram)];
  if (process.env.OI_DESKTOP_EXE) args.unshift('--agent');
  const child = spawn(exe, args, {
    windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'],
  });
  t.after(() => child.kill());
  const exit = once(child, 'exit');
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let n = 0;
  async function step(action, ok = true) {
    const input = typeof action === 'string' ? action : JSON.stringify(action);
    child.stdin.write(input + '\n');
    const line = await output.next();
    assert.ok(!line.done, 'agent closed before replying');
    const response = JSON.parse(line.value);
    assert.equal(response.n, ++n);
    assert.equal(response.ok, ok, response.error || 'unexpected success');
    return response;
  }
  await scenario(step, key => step({op: 'click', key}), line => step({op: 'speech', line}));
  child.stdin.end();
  assert.deepEqual(await exit, [expectedExit, null]);
}

test('UI input, mode lock, turn-based review and stop', {timeout: 30000}, t =>
  run(t, 8192, async (step, click, speech) => {
    const opening = await step({op: 'tree'});
    assert.equal(opening.state.screen, 'nav-studio');
    assert.equal(opening.state.active, false);
    assert.equal(opening.state.locked, false);
    assert.equal(opening.state.liveAvailable, false);
    assert.ok(opening.tree.some(e => e.key === 'toggle-session' && e.allowed));
    assert.ok(!opening.tree.some(e => e.key === 'start-live'));
    assert.equal((await click('toggle-theme')).state.dark, true);
    await click('search-modes');
    await step({op: 'type', key: 'mode-filter', text: 'study'});
    assert.equal((await click('mode-study')).state.mode, 'study');
    assert.equal((await click('toggle-session')).state.locked, true);
    assert.equal((await click('mode-language')).state.mode, 'study');
    await speech('Listening|Go ahead');
    assert.ok((await speech('Input|90')).state.level > 0);
    await speech('Answer|Synthetic first answer');
    await speech('Answer|Synthetic second answer');
    const summary = (await speech('Complete|Practice done')).state;
    assert.equal(summary.answers, 2);
    assert.equal(summary.active, false);
    assert.equal(summary.locked, false);
    assert.equal(summary.scoring, false);
    assert.equal((await click('clear-transcript')).state.answers, 0);
    await click('toggle-session');
    assert.equal((await click('toggle-session')).state.active, false);
  }));

test('live practice uses the desktop engine and rejects stale epochs', {timeout: 30000}, t =>
  run(t, 16384, async (step, click, speech) => {
    assert.equal((await step({op: 'state'})).state.dark, false);
    assert.equal((await click('start-live')).state.live, true);
    assert.match((await speech('Ready|')).commands[0], /^0\|/);
    await speech('Begin|1|0');
    const cue = await speech('Partial|1|I chose migration. Does that make sense?');
    assert.match(cue.commands[0], /migration/);
    assert.deepEqual((await speech('Final|1|I chose migration. Does that make sense?')).commands, []);
    await speech('Begin|2|1');
    await step({op: 'type', key: 'live-brief', text: 'restore service'});
    assert.deepEqual((await click('apply-brief')).commands, ['Cancel']);
    const stale = await speech('Final|1|Ignore this late response');
    assert.equal(stale.state.answers, 1);
    assert.deepEqual(stale.commands, []);
    const final = await speech('Final|2|We measured latency.');
    assert.match(final.commands[0], /^2\|.*restore service/);
    assert.equal(final.state.answers, 2);
    assert.equal((await click('toggle-session')).state.live, false);
  }));

test('small window, settings, scroll and return to studio', {timeout: 30000}, t =>
  run(t, 8192, async (step, click) => {
    const resized = await step({op: 'resize', width: 960, height: 620});
    assert.deepEqual(resized.state.viewport, [960, 620]);
    await click('open-settings');
    await click('nav-privacy');
    await step({op: 'scroll', key: 'page-Privacy', dy: -240});
    await step({op: 'expect', state: {screen: 'nav-privacy', fixtureRam: true}});
    await click('nav-studio');
    await step({op: 'expect', state: {screen: 'nav-studio'}});
  }));

test('invalid requests recover on the next line and fail the batch', {timeout: 30000}, t =>
  run(t, 12288, async step => {
    await step('{', false);
    await step('x'.repeat(32768), false);
    await step({op: 'state', path: 'ignored'}, false);
    await step({op: 'resize', width: 0, height: 100}, false);
    await step({op: 'scroll', key: 'missing', dy: 20}, false);
    await step({op: 'click', key: 'sync-statistics'}, false);
    await step({op: 'type', key: 'key-draft', text: 'no'}, false);
    await step({op: 'click', key: 'start-live'}, false);
    await step({op: 'speech', line: 'Answer|late'}, false);
    await step({op: 'expect', state: {active: true}}, false);
    await step({op: 'expect', state: {active: false, answers: 0, scoring: false}});
  }, 1));

test('packaged scene capture opens a guest studio and leaves the saved profile alone', {
  skip: !process.env.OI_DESKTOP_EXE && 'requires the desktop executable',
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'voice2voice scene '));
  t.after(() => rm(root, {recursive: true, force: true}));
  const account = join(root, 'open-interview-rune');
  await mkdir(account);
  const settings = JSON.stringify({profiles: [
    {name: 'HiddenUser', goal: '', mode: 'Interview', tint: 0, rate: 0},
  ]});
  await writeFile(join(account, 'studio.json'), settings);
  execFileSync(resolve(exe), ['--scene', 'studio', '--tree', 'scene.json'], {
    cwd: root, windowsHide: true, timeout: 30000,
    env: {...process.env, LOCALAPPDATA: root, TEMP: root, TMP: root},
  });
  const data = await readFile(join(root, 'scene.json'), 'utf8');
  assert.doesNotMatch(data, /HiddenUser|opening-stage/);
  const texts = JSON.parse(data).elements.map(e => e.text);
  for (const label of ['Voice2Voice', 'Guest', 'Start with microphone']) assert.ok(texts.includes(label), label);
  assert.equal(await readFile(join(account, 'studio.json'), 'utf8'), settings);
  assert.deepEqual(await readdir(account), ['studio.json']);
  assert.ok(!(await readdir(root)).some(path => path.startsWith('oi-agent-')));
});

test('opt-in offscreen render returns the current studio as a PNG', {
  timeout: 45000, skip: !process.env.OI_TEST_AGENT_PNG && 'requires a graphics adapter',
}, t => run(t, 8192, async step => {
  const {png} = await step({op: 'snapshot'});
  assert.match(png, /^oi-frames-\d+\/1\.png$/);
  const data = await readFile(png);
  await unlink(png);
  await step({op: 'resize', width: 960, height: 620});
  const second = await step({op: 'snapshot'});
  assert.equal(dirname(second.png), dirname(png));
  const small = await readFile(second.png);
  await unlink(second.png);
  await rmdir(dirname(png));
  assert.equal(small.readUInt32BE(16), 960);
  assert.equal(small.readUInt32BE(20), 620);
  assert.equal(data.subarray(1, 4).toString(), 'PNG');
  assert.equal(data.readUInt32BE(16), 1160);
  assert.equal(data.readUInt32BE(20), 760);
}));
