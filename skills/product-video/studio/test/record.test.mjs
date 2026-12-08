import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, readdir, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateScene, frameClock } from '../record.mjs';
import { importTake } from '../import.mjs';
import { countFrames } from '../frames.mjs';
import { startApp, saveLogin } from './fakeapp.mjs';
import { browsersPath } from './browsers.mjs';
import { scratch } from './scratch.mjs';

const STUDIO = dirname(dirname(fileURLToPath(import.meta.url)));
const BROWSERS = browsersPath();
let APP, HOME;

before(async () => {
  APP = await startApp();
  HOME = await scratch('walkthroughs-');
  await saveLogin(HOME, APP.origin);
});
after(() => APP.close());

// The fake app's switch, a restore entry for it, and steps that flip it off.
const scene = (steps, { restore = true, url } = {}) => `
const THING = (page) => page.getByRole('switch', { name: 'Enable Thing' });
const OPEN = ({ page }) => page.getByRole('button', { name: 'Settings' }).click();
export default {
  url: '${url ?? `${APP.origin}/app`}',
  scale: 1,
  steps: [
    { do: ({ click, page }) => click(page.getByRole('button', { name: 'Settings' })), check: ({ page }) => THING(page) },
    { do: ({ toggle, page }) => toggle('thing-off', THING(page), false) },
    ${steps}
  ],
  ${restore ? `restore: { 'Thing switch': { open: OPEN, read: ({ page }) => THING(page).isChecked(), set: ({ toggle, page }, v) => toggle('restore-thing', THING(page), v) } },` : ''}
};`;

async function film(scenes) {
  const dir = await scratch('film-');
  await mkdir(join(dir, 'scenes'));
  for (const [name, body] of Object.entries(scenes)) await writeFile(join(dir, 'scenes', `${name}.scene.mjs`), body);
  return dir;
}
// Async, so the fake app (in this process) can answer the browser while record.mjs runs.
function run(args, env = { WALKTHROUGHS: HOME }) {
  const child = spawn('node', [join(STUDIO, 'record.mjs'), ...args], { env: { ...process.env, ...env } });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  return new Promise((ok) => child.on('exit', (status) => ok({ status, stdout, stderr })));
}
const record = (...args) => run(args);
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
const settle = () => new Promise((r) => setTimeout(r, 300));

test('a take records frames, events with the step marks, and puts the switch back', async () => {
  APP.state.thing = true;
  const dir = await film({ flip: scene(`{ do: ({ pause }) => pause(0.5), mark: { thing: ({ page }) => page.getByRole('switch', { name: 'Enable Thing' }) } },`) });
  const r = await record(dir, 'record', 'flip');
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines[0], 'read Thing switch: true');
  assert.equal(lines[1], 'taking rec/flip');
  assert.match(lines[2], /^rec\/flip: \d+ frames, [\d.]+ s, 1 marks$/);
  assert.equal(lines[3], 'set Thing switch back to true (it was false)');
  assert.match(lines[4], /^rec\/flip: packed \d+ frames into frames\.mp4$/);
  await settle();
  assert.equal(APP.state.thing, true);
  const events = await readJson(join(dir, 'rec', 'flip', 'events.json'));
  assert.deepEqual(events.events.filter((e) => e.kind !== 'step').map((e) => [e.kind, e.name]), [
    ['click', "getByRole('button', { name: 'Settings' })"], ['click', 'thing-off'], ['state', 'thing-off'],
  ]);
  assert.deepEqual(Object.keys(events.marks), ['thing']);
  assert.equal((await readJson(join(dir, 'rec', 'flip', 'restore.json'))).restored, true);
  const frames = await readJson(join(dir, 'rec', 'flip', 'frames.json'));
  assert.deepEqual((await readdir(join(dir, 'rec', 'flip'))).sort(), ['events.json', 'frames.json', 'frames.mp4', 'restore.json']);
  // every picture once, then the last picture again at the end of the take, where late marks sit
  assert.deepEqual(frames.frames.map((f) => f.i), [...frames.frames.slice(0, -1).keys(), frames.frames.length - 2]);
  assert.equal(countFrames(join(dir, 'rec', 'flip', 'frames.mp4')), frames.frames.length - 1);
  assert.deepEqual(frames.frames.at(-1), { ...frames.frames.at(-2), t: events.end });
  assert.ok(Object.values(events.marks).every((m) => m.t <= frames.duration), 'no mark after the last frame');
});

test('toggle clicks the input when a click on the track does not flip the switch', async () => {
  APP.state.stubborn = true;
  const dir = await film({ stubborn: `export default {
    url: '${APP.origin}/app', scale: 1,
    steps: [
      { do: ({ click, page }) => click(page.getByRole('button', { name: 'Settings' })) },
      { do: ({ toggle, page }) => toggle('stubborn-off', page.getByRole('switch', { name: 'Enable Stubborn' }), false) },
    ],
  };` });
  const r = await record(dir, 'record', 'stubborn');
  assert.equal(r.status, 0, r.stderr);
  await settle();
  assert.equal(APP.state.stubborn, false);
  const events = await readJson(join(dir, 'rec', 'stubborn', 'events.json'));
  assert.deepEqual(events.events.filter((e) => e.kind === 'state'), [{ kind: 'state', name: 'stubborn-off', checked: false, t: events.events.at(-1).t }]);
});

test('a scene that throws mid-take still puts the switch back', async () => {
  APP.state.thing = true;
  const dir = await film({ crash: scene(`{ say: 'Something breaks.', do: () => { throw new Error('the page fell over'); } },`) });
  const r = await record(dir, 'record', 'crash');
  assert.equal(r.status, 1);
  assert.equal(r.stderr, 'step 3 ("Something breaks.") did not happen on screen: the page fell over\n');
  assert.equal(r.stdout, 'read Thing switch: true\ntaking rec/crash\nset Thing switch back to true (it was false)\n');
  await settle();
  assert.equal(APP.state.thing, true);
  assert.equal((await readJson(join(dir, 'rec', 'crash', 'restore.json'))).restored, true);
});

function startTake(dir, name, out = 'rec') {
  const child = spawn('node', [join(STUDIO, 'record.mjs'), dir, 'record', name, '--out', out], { env: { ...process.env, WALKTHROUGHS: HOME } });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  const exited = new Promise((ok) => child.on('exit', (code, signal) => ok({ code, signal, output: () => output })));
  return { child, exited };
}
async function whenOff() {
  // generous: on a loaded machine a browser takes many seconds to start
  for (let i = 0; i < 1200 && APP.state.thing; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(APP.state.thing, false, 'the take switched the setting off');
}

test('SIGTERM mid-take stops the take and puts the switch back', async () => {
  APP.state.thing = true;
  const dir = await film({ slow: scene(`{ do: ({ pause }) => pause(60) },`) });
  const { child, exited } = startTake(dir, 'slow');
  await whenOff();
  child.kill('SIGTERM');
  const { code, output } = await exited;
  assert.equal(code, 143);
  assert.equal(output(), 'read Thing switch: true\ntaking rec/slow\nSIGTERM: stopping the take and putting the settings back\nset Thing switch back to true (it was false)\n');
  await settle();
  assert.equal(APP.state.thing, true);
});

test('SIGINT (Ctrl-C) mid-take stops the take and puts the switch back', async () => {
  APP.state.thing = true;
  const dir = await film({ slow: scene(`{ do: ({ pause }) => pause(60) },`) });
  const { child, exited } = startTake(dir, 'slow');
  await whenOff();
  child.kill('SIGINT');
  const { code, output } = await exited;
  assert.equal(code, 130);
  assert.equal(output(), 'read Thing switch: true\ntaking rec/slow\nSIGINT: stopping the take and putting the settings back\nset Thing switch back to true (it was false)\n');
  await settle();
  assert.equal(APP.state.thing, true);
});

// Two settings; reading the second is slow. A signal as the take starts lands while its browser
// launches: the take must not get to change anything while restore runs.
const slowTwo = () => `
const THING = (page) => page.getByRole('switch', { name: 'Enable Thing' });
const STUBBORN = (page) => page.getByRole('switch', { name: 'Enable Stubborn' });
const OPEN = ({ page }) => page.getByRole('button', { name: 'Settings' }).click();
export default {
  url: '${APP.origin}/app', scale: 1,
  steps: [
    { do: ({ click, page }) => click(page.getByRole('button', { name: 'Settings' })) },
    { do: ({ toggle, page }) => toggle('thing-off', THING(page), false) },
    { do: ({ pause }) => pause(60) },
  ],
  restore: {
    'Thing switch': { open: OPEN, read: ({ page }) => THING(page).isChecked(), set: ({ toggle, page }, v) => toggle('r1', THING(page), v) },
    Stubborn: { open: async (h) => { await OPEN(h); await h.page.waitForTimeout(6000); }, read: ({ page }) => STUBBORN(page).isChecked(), set: ({ toggle, page }, v) => toggle('r2', STUBBORN(page), v) },
  },
};`;

test('a signal while the take starts never lets the take change a setting restore already read', async () => {
  APP.state.thing = true; APP.state.stubborn = true;
  const dir = await film({ two: slowTwo() });
  const { child, exited } = startTake(dir, 'two');
  let out = '';
  // the take has started and its browser is launching
  child.stdout.on('data', (d) => { out += d; if (out.includes('taking rec/two')) child.kill('SIGTERM'); });
  const { code, output } = await exited;
  assert.equal(code, 143);
  assert.equal(output(), 'read Thing switch: true\nread Stubborn: true\ntaking rec/two\nSIGTERM: stopping the take and putting the settings back\nThing switch is still true\nStubborn is still true\n');
  await settle();
  assert.deepEqual([APP.state.thing, APP.state.stubborn], [true, true]);
  assert.equal((await readJson(join(dir, 'rec', 'two', 'restore.json'))).restored, true);
});

const brokenFirst = () => `
const THING = (page) => page.getByRole('switch', { name: 'Enable Thing' });
const OPEN = ({ page }) => page.getByRole('button', { name: 'Settings' }).click();
export default {
  url: '${APP.origin}/app', scale: 1,
  steps: [
    { do: ({ click, page }) => click(page.getByRole('button', { name: 'Settings' })) },
    { do: ({ toggle, page }) => toggle('thing-off', THING(page), false) },
  ],
  restore: {
    Broken: { read: () => Date.now(), set: () => { throw new Error('selector moved'); } },
    'Thing switch': { open: OPEN, read: ({ page }) => THING(page).isChecked(), set: ({ toggle, page }, v) => toggle('r1', THING(page), v) },
  },
};`;

test('a restore entry that fails does not stop the others, keeps the file unrestored and is named', async () => {
  APP.state.thing = true;
  const dir = await film({ broken: brokenFirst(), other: scene('', { restore: false }) });
  const r = await record(dir, 'record', 'broken');
  assert.equal(r.status, 1);
  const err = r.stderr.trim().split('\n');
  assert.equal(err[0], 'could not put back Broken: selector moved');
  assert.equal(err[1], `rec/broken: one setting is not back: "Broken" (selector moved). Put it back by hand or fix the restore entry in scenes/broken.scene.mjs, then run node record.mjs ${dir} restore broken --out rec`);
  assert.match(r.stdout, /set Thing switch back to true \(it was false\)\n$/);
  await settle();
  assert.equal(APP.state.thing, true);
  const saved = await readJson(join(dir, 'rec', 'broken', 'restore.json'));
  assert.deepEqual([saved.restored, saved.failures], [false, { Broken: 'selector moved' }]);
  // The next record says which setting is stuck before it records anything.
  const next = await record(dir, 'record', 'other');
  assert.equal(next.status, 1);
  assert.equal(next.stdout.split('\n')[0], 'rec/broken did not finish: putting its settings back first');
  assert.equal(next.stderr.trim().split('\n').at(-1), err[1]);
  assert.equal(existsSync(join(dir, 'rec', 'other')), false);
});

test('a set that does not take fails on the re-read', async () => {
  APP.state.thing = true;
  const lazy = `
const THING = (page) => page.getByRole('switch', { name: 'Enable Thing' });
export default {
  url: '${APP.origin}/app', scale: 1,
  steps: [
    { do: ({ click, page }) => click(page.getByRole('button', { name: 'Settings' })) },
    { do: ({ toggle, page }) => toggle('thing-off', THING(page), false) },
  ],
  restore: { 'Lazy Thing': { open: ({ page }) => page.getByRole('button', { name: 'Settings' }).click(), read: ({ page }) => THING(page).isChecked(), set: () => {} } },
};`;
  const dir = await film({ lazy });
  const r = await record(dir, 'record', 'lazy');
  assert.equal(r.status, 1);
  assert.equal(r.stderr.split('\n')[0], 'could not put back Lazy Thing: it did not go back to true: it reads false');
  assert.equal((await readJson(join(dir, 'rec', 'lazy', 'restore.json'))).restored, false);
  APP.state.thing = true;
});

test('SIGHUP (the terminal closing) mid-take stops the take and puts the switch back', async () => {
  APP.state.thing = true;
  const dir = await film({ slow: scene(`{ do: ({ pause }) => pause(60) },`) });
  const { child, exited } = startTake(dir, 'slow');
  await whenOff();
  child.kill('SIGHUP');
  const { code, output } = await exited;
  assert.equal(code, 129);
  assert.equal(output(), 'read Thing switch: true\ntaking rec/slow\nSIGHUP: stopping the take and putting the settings back\nset Thing switch back to true (it was false)\n');
  await settle();
  assert.equal(APP.state.thing, true);
});

test('a read that returns nothing stops record before the take, with nothing changed', async () => {
  APP.state.thing = true;
  const dir = await film({ u: scene('').replace("read: ({ page }) => THING(page).isChecked()", 'read: async ({ page }) => { await THING(page).isChecked(); }') });
  const r = await record(dir, 'record', 'u');
  assert.equal(r.status, 1);
  assert.equal(r.stderr, 'could not read Thing switch: its read returned nothing (a missing return?)\n');
  assert.equal(r.stdout, '');
  assert.equal(APP.state.thing, true);
  assert.equal(existsSync(join(dir, 'rec', 'u')), false);
});

test('a saved setting with no value is a failure, never a skip', async () => {
  const dir = await film({ flip: scene('') });
  await mkdir(join(dir, 'rec', 'flip'), { recursive: true });
  await writeFile(join(dir, 'rec', 'flip', 'restore.json'), JSON.stringify({ scene: 'flip', names: ['Thing switch'], values: {}, restored: false }));
  const r = await record(dir, 'restore', 'flip');
  assert.equal(r.status, 1);
  assert.equal(r.stderr.split('\n')[0], 'could not put back Thing switch: restore.json has no saved value for it');
  assert.equal((await readJson(join(dir, 'rec', 'flip', 'restore.json'))).restored, false);
});

test('every leftover take is tried before record stops on the ones still not back', async () => {
  APP.state.thing = false;
  const dir = await film({ broken: brokenFirst(), flip: scene(''), other: scene('', { restore: false }) });
  for (const [name, values] of [['broken', { Broken: 1, 'Thing switch': true }], ['flip', { 'Thing switch': true }]]) {
    await mkdir(join(dir, 'rec', name), { recursive: true });
    await writeFile(join(dir, 'rec', name, 'restore.json'), JSON.stringify({ scene: name, names: Object.keys(values), values, restored: false }));
  }
  const r = await record(dir, 'record', 'other');
  assert.equal(r.status, 1);
  assert.deepEqual(r.stdout.split('\n').filter((l) => l.includes('did not finish')), [
    'rec/broken did not finish: putting its settings back first', 'rec/flip did not finish: putting its settings back first',
  ]);
  assert.equal(r.stderr.trim().split('\n').at(-1).startsWith('rec/broken: one setting is not back: "Broken" (selector moved).'), true);
  assert.equal((await readJson(join(dir, 'rec', 'flip', 'restore.json'))).restored, true);
  assert.equal(existsSync(join(dir, 'rec', 'other')), false);
  await settle();
  assert.equal(APP.state.thing, true);
});

test('--replace keeps the old take when the reads fail', async () => {
  APP.state.thing = true;
  const dir = await film({ flip: scene('') });
  assert.equal((await record(dir, 'record', 'flip')).status, 0);
  await writeFile(join(dir, 'scenes', 'flip.scene.mjs'), scene('').replace("read: ({ page }) => THING(page).isChecked()", 'read: () => undefined'));
  const r = await record(dir, 'record', 'flip', '--replace');
  assert.equal(r.status, 1);
  assert.equal(existsSync(join(dir, 'rec', 'flip', 'frames.json')), true);
});

test('restore waits for the take to stop before it starts, however long the take takes to close', async () => {
  const dir = await film({ none: "export default { url: 'http://127.0.0.1:9/', steps: [{ do: () => {} }] };" });
  const child = join(dir, 'child.mjs');
  await writeFile(child, `
    import { writeFileSync } from 'node:fs';
    import { guarded, loadScene } from ${JSON.stringify(join(STUDIO, 'record.mjs'))};
    const film = ${JSON.stringify(dir)};
    const scene = await loadScene(film, 'none');
    await guarded(film, scene, film + '/rec/none', 'none', async (onStop) => {
      // a take whose browser takes 1.5 s to close
      onStop(async () => { await new Promise((r) => setTimeout(r, 1500)); writeFileSync(film + '/closed', new Date().toISOString()); });
      process.kill(process.pid, 'SIGTERM');
      await new Promise(() => setInterval(() => {}, 1000));   // a take that is still running
    });`);
  // bounded: a regression that never lets restore start would otherwise hang the suite
  // SIGKILL: the child's own SIGTERM handler would swallow the default kill
  const r = spawnSync('node', [child], { encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL' });
  assert.equal(r.signal, null, 'the child did not finish within 30 s');
  assert.equal(r.status, 143, r.stderr);
  const closed = await readFile(join(dir, 'closed'), 'utf8');
  const { restoredAt } = await readJson(join(dir, 'rec', 'none', 'restore.json'));
  assert.ok(restoredAt >= closed, `restored at ${restoredAt}, before the take closed at ${closed}`);
});

test('a setting the app did not keep fails, because the re-read is from a fresh page', async () => {
  const forgetful = `
const F = (page) => page.getByRole('switch', { name: 'Enable Forgetful' });
export default {
  url: '${APP.origin}/app', scale: 1,
  steps: [{ do: () => {} }],
  restore: { Forgetful: { open: ({ page }) => page.getByRole('button', { name: 'Settings' }).click(), read: ({ page }) => F(page).isChecked(), set: ({ toggle, page }, v) => toggle('r', F(page), v) } },
};`;
  const dir = await film({ forgetful });
  await mkdir(join(dir, 'rec', 'forgetful'), { recursive: true });
  await writeFile(join(dir, 'rec', 'forgetful', 'restore.json'), JSON.stringify({ scene: 'forgetful', names: ['Forgetful'], values: { Forgetful: false }, restored: false }));
  const r = await record(dir, 'restore', 'forgetful');
  assert.equal(r.status, 1);
  assert.equal(r.stderr.split('\n')[0], 'could not put back Forgetful: it did not go back to false: it reads true');
});

test('a read that returns something restore.json cannot keep (a function) stops before the take', async () => {
  APP.state.thing = true;
  const dir = await film({ fn: scene('').replace("read: ({ page }) => THING(page).isChecked()", 'read: () => () => true') });
  const r = await record(dir, 'record', 'fn');
  assert.equal(r.status, 1);
  assert.equal(r.stderr, 'could not read Thing switch: its read returned function, which restore.json cannot keep exactly\n');
  assert.equal(r.stdout, '');
  assert.equal(existsSync(join(dir, 'rec', 'fn')), false);
});

test('a signal during the reads with --replace keeps the old take', async () => {
  APP.state.thing = true;
  const slowRead = scene('').replace("open: OPEN,", "open: async (h) => { console.log('reading'); await OPEN(h); await h.page.waitForTimeout(3000); },");
  const dir = await film({ flip: slowRead });
  assert.equal((await record(dir, 'record', 'flip')).status, 0);
  const child = spawn('node', [join(STUDIO, 'record.mjs'), dir, 'record', 'flip', '--replace'], { env: { ...process.env, WALKTHROUGHS: HOME } });
  let out = '';
  child.stdout.on('data', (d) => { out += d; if (out.includes('reading')) child.kill('SIGTERM'); });
  const code = await new Promise((ok) => child.on('exit', ok));
  assert.equal(code, 143);
  assert.equal(existsSync(join(dir, 'rec', 'flip', 'frames.json')), true, 'the old take is still there');
  assert.equal(APP.state.thing, true);
});

test('event times and frame times count from the first frame', () => {
  const clock = frameClock();
  assert.deepEqual([clock.started(), clock.now(1000)], [false, 0]);
  // the first frame was painted at 1000.000 s and reached the recorder later: times count from its paint
  assert.deepEqual([clock.frame(1000), clock.frame(1000.5), clock.started()], [0, 0.5, true]);
  assert.equal(+clock.now(1000.75).toFixed(3), 0.75);
});

test('after a SIGKILL, the next record of any scene restores the killed take first', async () => {
  APP.state.thing = true;
  const dir = await film({ slow: scene(`{ do: ({ pause }) => pause(60) },`), other: scene('', { restore: false }) });
  const { child, exited } = startTake(dir, 'slow', 'rec-kill');
  await whenOff();
  child.kill('SIGKILL');
  assert.equal((await exited).signal, 'SIGKILL');
  assert.equal((await readJson(join(dir, 'rec-kill', 'slow', 'restore.json'))).restored, false);
  assert.equal(APP.state.thing, false);
  APP.state.thing = false;
  const r = await record(dir, 'record', 'other');
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.deepEqual(lines.slice(0, 2), ['rec-kill/slow did not finish: putting its settings back first', 'set Thing switch back to true (it was false)']);
  assert.equal((await readJson(join(dir, 'rec-kill', 'slow', 'restore.json'))).restored, true);
});

test('restore puts a killed take back by hand, from its --out folder', async () => {
  APP.state.thing = true;
  const dir = await film({ slow: scene(`{ do: ({ pause }) => pause(60) },`) });
  const { child, exited } = startTake(dir, 'slow', 'rec-kill');
  await whenOff();
  child.kill('SIGKILL');
  await exited;
  const r = await record(dir, 'restore', 'slow', '--out', 'rec-kill');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'set Thing switch back to true (it was false)\n');
  await settle();
  assert.equal(APP.state.thing, true);
});

test('record will not replace a take unless asked', async () => {
  APP.state.thing = true;
  const dir = await film({ flip: scene('') });
  assert.equal((await record(dir, 'record', 'flip')).status, 0);
  const again = await record(dir, 'record', 'flip');
  assert.equal(again.status, 1);
  assert.equal(again.stderr, 'rec/flip already holds a take: pass --replace to record over it, or --out to record beside it\n');
  assert.equal((await record(dir, 'record', 'flip', '--replace')).status, 0);
});

test('an empty WALKTHROUGHS finds the saved login in ~/walkthroughs', async () => {
  APP.state.thing = true;
  const home = await scratch('record-home-');
  await symlink(HOME, join(home, 'walkthroughs'));
  const dir = await film({ flip: scene('') });
  const r = await run([dir, 'record', 'flip'], { WALKTHROUGHS: '', HOME: home, PLAYWRIGHT_BROWSERS_PATH: BROWSERS });
  assert.equal(r.status, 0, r.stderr);
});

test('a page that lands on a login says the saved login has expired, and changes nothing', async () => {
  const other = await scratch('no-login-');
  const dir = await film({ flip: scene('') });
  const r = await run([dir, 'record', 'flip'], { WALKTHROUGHS: other });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, `the saved login for ${new URL(APP.origin).host} has expired: run node record.mjs login ${APP.origin}\n`);
  assert.equal(existsSync(join(dir, 'rec', 'flip', 'restore.json')), false);
});

test('probe runs the steps unrecorded, saves the screen and puts the switch back', async () => {
  APP.state.thing = true;
  const dir = await film({ flip: scene('') });
  const r = await record(dir, 'probe', 'flip');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `read Thing switch: true\nall 2 steps ran; the screen at the end: ${join(dir, 'probe', 'flip', 'probe.png')} and probe.txt\nset Thing switch back to true (it was false)\n`);
  assert.match(await readFile(join(dir, 'probe', 'flip', 'probe.txt'), 'utf8'), /switch "Enable Thing"/);
  await settle();
  assert.equal(APP.state.thing, true);
});

test('scene files get plain errors', async () => {
  assert.deepEqual(validateScene(null), ['the scene file must "export default" an object with url and steps']);
  assert.deepEqual(validateScene({
    url: 'localhost:3000', scale: 5, before: 'open', colour: 'red',
    steps: [{ say: 'Hi.' }, { do: 'click', mark: { a: 'x' }, wait: 2 }, { check: () => null, timeout: -1 }],
    restore: { 'A switch': { read: () => true }, 'B switch': { open: 'x', read: () => 1, set: () => {} } },
  }), [
    'unknown field "colour" (a scene takes url, scale, before, steps, restore)',
    'url must be the http(s) address the take starts from',
    'scale must be a device scale from 1 to 4',
    'before must be a function that gets to the page the take starts on; it runs on every arrival, including the reads and the restore, so it must not change a setting',
    'step 1 ("Hi.") needs a do, a check or a mark',
    'step 2 has an unknown field "wait" (a step takes say, do, check, mark, timeout)',
    'step 2: do must be a function',
    'step 2: mark must map each name to a function that returns a locator',
    'step 3: timeout must be seconds above 0',
    'restore "A switch" needs read and set functions',
    'restore "B switch": open must be a function',
  ]);
  assert.deepEqual(validateScene({ url: 'http://x', steps: [] }), ['steps must be a list with at least one step']);
});

test('a check or mark that is async is named: each must return a locator', () => {
  assert.deepEqual(validateScene({
    url: 'http://x',
    steps: [{ check: async ({ page }) => page.getByText('Saved') }, { do: () => {}, mark: { a: ({ page }) => page.locator('a'), b: async ({ page }) => page.locator('b') } }],
  }), [
    'step 1: check must return a locator, so it cannot be async (wait in do)',
    'step 2: each mark must return a locator, so it cannot be async',
  ]);
});

test('a scene file with errors stops record before anything runs', async () => {
  const dir = await film({ bad: "export default { url: 'http://localhost:3000', steps: [{ say: 'Hi.' }] };" });
  const r = await record(dir, 'record', 'bad');
  assert.equal(r.status, 1);
  assert.equal(r.stderr, 'scenes/bad.scene.mjs:\n  step 1 ("Hi.") needs a do, a check or a mark\n');
  assert.equal((await record(dir, 'record', 'missing')).stderr, `there is no scene file scenes/missing.scene.mjs in ${dir}\n`);
});

test('import: a Retina-size recording gets half its size as viewport, and frames at 30 fps', async () => {
  const dir = await film({});
  const mov = join(dir, 'screen.mov');
  spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=2560x1600:r=60:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-f', 'mov', mov]);
  const r = await importTake(dir, mov, 'demo');
  assert.deepEqual({ count: r.count, viewport: r.viewport, scale: r.scale }, { count: 30, viewport: { width: 1280, height: 800 }, scale: 2 });
  const frames = await readJson(join(dir, 'rec', 'demo', 'frames.json'));
  assert.deepEqual([frames.count, frames.frames[1], frames.viewport, frames.video], [30, { file: 'f_000002.jpg', t: 0.0333, i: 1 }, { width: 1280, height: 800 }, { file: 'frames.mp4', fps: 30 }]);
  assert.deepEqual((await readdir(join(dir, 'rec', 'demo'))).sort(), ['events.json', 'frames.json', 'frames.mp4']);
  assert.equal(countFrames(join(dir, 'rec', 'demo', 'frames.mp4')), 30);
  assert.deepEqual(await readJson(join(dir, 'rec', 'demo', 'events.json')), { scene: 'demo', source: 'screen.mov', viewport: { width: 1280, height: 800 }, frameScale: 2, events: [], marks: {} });
  await assert.rejects(importTake(dir, mov, 'demo'), { message: 'rec/demo already holds a take: pass --replace to import over it' });
  await writeFile(join(dir, 'rec', 'demo', 'restore.json'), JSON.stringify({ scene: 'demo', values: { a: true }, restored: false }));
  await assert.rejects(importTake(dir, mov, 'demo', { replace: true }), { message: `rec/demo holds a take whose settings were not put back: run node record.mjs ${dir} restore demo --out rec first` });
  assert.equal(existsSync(join(dir, 'rec', 'demo', 'restore.json')), true);
  const small = join(dir, 'small.mov');
  spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1440x900:r=30:d=0.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-f', 'mov', small]);
  assert.deepEqual((await importTake(dir, small, 'small')).viewport, { width: 1440, height: 900 });
  // H.264 needs even sides, so an odd-sized recording loses one row and column
  const odd = join(dir, 'odd.mov');
  spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=1001x701:r=30:d=0.5', '-c:v', 'png', '-f', 'mov', odd]);
  assert.deepEqual((await importTake(dir, odd, 'odd')).viewport, { width: 1001, height: 701 });
  assert.equal(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', join(dir, 'rec', 'odd', 'frames.mp4')], { encoding: 'utf8' }).stdout.trim(), '1000,700');
});
