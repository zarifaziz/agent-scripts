import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import { execFileSync, spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate } from '../validate.mjs';
import { GRID } from './fixture.mjs';
import { scratch } from './scratch.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const STUDIO = dirname(HERE);
const MARKS = {
  list: { t: 4.5, x: 240, y: 120, w: 960, h: 640 },
  'tile-mail': { t: 1, x: 280, y: 230, w: 880, h: 101 },
  'mail-switch': { t: 1, x: 1100, y: 265, w: 56, h: 32 },
  'tile-files': { t: 4.5, x: 280, y: 350, w: 880, h: 101 },
  'files-switch': { t: 4.5, x: 1100, y: 385, w: 56, h: 32 },
};

// A film folder with the fixture's grid, logos and take metadata, but no frames.
async function film(parent) {
  const dir = await scratch('film-', parent);
  await mkdir(join(dir, 'kit', 'logos'), { recursive: true });
  await mkdir(join(dir, 'rec', 'app'), { recursive: true });
  await writeFile(join(dir, 'kit', 'grid.json'), JSON.stringify(GRID));
  for (const f of ['chat.svg', 'files.svg', 'mail.svg']) await copyFile(join(HERE, 'fixture', 'logos', f), join(dir, 'kit', 'logos', f));
  const frames = Array.from({ length: 80 }, (_, i) => ({ file: `f_${i}.jpg`, t: i / 10 }));
  await writeFile(join(dir, 'rec', 'app', 'frames.json'), JSON.stringify({ count: 80, duration: 7.9, frames }));
  await writeFile(join(dir, 'rec', 'app', 'events.json'), JSON.stringify({ marks: MARKS }));
  return dir;
}

let n = 0;
async function timeline(dir, body) {
  const file = join(dir, `timeline-${n++}.mjs`);
  await writeFile(file, body);
  return file;
}
const FIXTURE = join(HERE, 'fixture', 'timeline.mjs');

test('the fixture timeline is valid, with no warnings', async () => {
  const dir = await film();
  assert.deepEqual(await validate(dir, FIXTURE), { errors: [], warnings: [] });
});

test('every rule prints its own plain error', async () => {
  const dir = await film();
  const file = await timeline(dir, `export default {
    takes: { app: 'rec/app', gone: 'rec/gone' },
    formats: ['16:9', '4:5'],
    holds: [[10, 8, '']],
    sound: true,
    shots: [
      { type: 'hook', at: 0, lines: [{ text: 'Two *accents* here *now.*', beats: [1, 2, 3, 4], out: 4 }], colour: 'red' },
      { type: 'footage', at: 9.5, take: 'app', line: { text: 'Turn it *on.*', beats: [10, 11] },
        play: [[10, 1.0], [10.25, 2.0], [11, 20]],
        camera: [{ at: 9.5, rect: [0, 0, 1600, 0] }, { at: 10.25, rect: [0, 0, 100, 100] }, { at: 11, on: 'nope' }] },
      { type: 'chain', at: 12, take: 'other', play: [[12, 1]], path: [{ at: 12, on: 'list' }] },
      { type: 'chapter', at: 14, line: { text: 'Then *you.*', beats: [14, 15], out: 18 } },
      { type: 'hook', at: 16, payoff: true },
      { type: 'end', at: 20, logos: [{ src: 'kit/logos/none.svg', at: 25 }], line: { text: 'Bye *now', beats: [21, 22] } },
    ],
  };`);
  assert.deepEqual(await validate(dir, file), {
    errors: [
      'the timeline has an unknown field "sound" (fields: takes, formats, shots, holds)',
      "formats must be a list of '16:9' and/or '1:1'",
      'take "gone" points at rec/gone, which has no frames.json in the film folder',
      "hold 1 must be [from, to, 'reason'] with from before to and a reason",
      'shot 1 (hook at beat 0): unknown field "colour" (a hook shot takes type, at, lines, line, still, say)',
      'shot 1 (hook at beat 0): a hook is at most 2 bars (8 beats); this one runs 9.5',
      'shot 1 (hook at beat 0): line "Two *accents* here *now.*" has 2 accents; a line has one',
      'shot 1 (hook at beat 0): "Two *accents* here *now.*": the last word (beat 4) rises at or after the line leaves (beat 4)',
      "shot 1 (hook at beat 0): the hook's first word must rise on beat 0",
      'shot 2 (footage at beat 9.5): "at" must be a whole beat',
      'shot 2 (footage at beat 9.5): line "Turn it *on.*" has 3 words but 2 beats',
      "shot 2 (footage at beat 9.5): play must start at the shot's beat 9.5, not 10",
      'shot 2 (footage at beat 9.5): play entry 2 cuts on beat 10.25; cuts inside a shot sit on whole or half beats',
      'shot 2 (footage at beat 9.5): play entry 3: src 20 s is outside the take (0 to 7.90 s)',
      'shot 2 (footage at beat 9.5): camera key 1: rect must be [x, y, w, h] with w and h above 0',
      'shot 2 (footage at beat 9.5): camera key 2 cuts on beat 10.25; cuts inside a shot sit on whole or half beats',
      'shot 2 (footage at beat 9.5): camera key 3: no mark named "nope" in rec/app/events.json (marks there: list, tile-mail, mail-switch, tile-files, files-switch)',
      'shot 3 (chain at beat 12): take "other" is not in takes (app, gone)',
      'shot 4 (chapter at beat 14): a chapter holds at least 1 bar (4 beats); this one runs 2',
      'shot 4 (chapter at beat 14): "Then *you.*": out (beat 18) is after the shot ends (beat 16)',
      'shot 5 (hook at beat 16): unknown field "payoff" (a hook shot takes type, at, lines, line, still, say)',
      'shot 5 (hook at beat 16): a hook can only be the first shot',
      'shot 5 (hook at beat 16): the payoff must be a footage or chain shot',
      'shot 6 (end at beat 20): "Bye *now" opens an accent with * but never closes it',
      'shot 6 (end at beat 20): logo 1: kit/logos/none.svg is not in the film folder',
      'shot 6 (end at beat 20): logo 1 needs a label',
      'shot 6 (end at beat 20): logo 1 must rise inside the shot (beats 20 to 24)',
    ],
    warnings: [],
  });
});

test('a mark taken far from the seconds a shot plays is a warning, not an error', async () => {
  const dir = await film();
  const file = await timeline(dir, (await import('node:fs')).readFileSync(FIXTURE, 'utf8').replace("play: [[8, 4.0]]", 'play: [[8, 0.0]]'));
  assert.deepEqual(await validate(dir, file), {
    errors: [],
    warnings: [
      'shot 3 (chain at beat 8): mark "list" was taken at 4.50 s, but the shot plays 0.00 to 2.00 s of the take: its box may not match what is on screen',
      'shot 3 (chain at beat 8): mark "tile-files" was taken at 4.50 s, but the shot plays 0.00 to 2.00 s of the take: its box may not match what is on screen',
      'shot 3 (chain at beat 8): mark "files-switch" was taken at 4.50 s, but the shot plays 0.00 to 2.00 s of the take: its box may not match what is on screen',
    ],
  });
});

test('the payoff must sit on the drop, and there must be exactly one', async () => {
  const dir = await film();
  const src = (await import('node:fs')).readFileSync(FIXTURE, 'utf8');
  assert.deepEqual((await validate(dir, await timeline(dir, src.replace('payoff: true,', '')))).errors, ['exactly one shot needs payoff: true (found 0)']);
  const moved = src.replace("{ type: 'footage', at: 4, take: 'app',", "{ type: 'footage', at: 4, take: 'app', payoff: true,");
  assert.deepEqual((await validate(dir, await timeline(dir, moved))).errors, [
    'shot 2 (footage at beat 4): the payoff must start on the drop, beat 16 (bar 4)',
    'exactly one shot needs payoff: true (found 2)',
  ]);
});

test('voice clips must exist and fit their shot', async () => {
  const dir = await film();
  const src = (await import('node:fs')).readFileSync(FIXTURE, 'utf8').replace("{ type: 'chapter', at: 12,", "{ type: 'chapter', at: 12, say: 'Then you ask.',");
  const file = await timeline(dir, src);
  assert.deepEqual((await validate(dir, file)).errors, ['some shots have a say line but .voice/lengths.json is missing: run voice.mjs first']);
  await mkdir(join(dir, '.voice'));
  await writeFile(join(dir, '.voice', 'lengths.json'), JSON.stringify({ 'Then you ask.': 2.4 }));
  assert.deepEqual((await validate(dir, file)).errors, ['shot 4 (chapter at beat 12): the voice clip is 2.40 s but the shot is 2.00 s: shorten the line or lengthen the shot']);
  await writeFile(join(dir, '.voice', 'lengths.json'), JSON.stringify({ 'Then you ask.': 1.9 }));
  assert.deepEqual((await validate(dir, file)).errors, []);
});

test('more than 90 say lines are refused before anything else', async () => {
  const dir = await film();
  const shots = (n) => Array.from({ length: n }, (_, i) => `{ type: 'chapter', at: ${i}, line: { text: 'Line ${i}.', beats: [${i}] }, say: 'Line ${i}.' }`).join(',\n');
  const at90 = await timeline(dir, `export default { takes: {}, formats: ['16:9'], shots: [${shots(90)}] };`);
  assert.equal((await validate(dir, at90)).errors.some((e) => e.includes('say lines')), false);
  const at91 = await timeline(dir, `export default { takes: {}, formats: ['16:9'], shots: [${shots(91)}] };`);
  assert.deepEqual(await validate(dir, at91), { errors: ['the timeline has 91 say lines, and a film takes at most 90: cut some lines'], warnings: [] });
});

test('a missing grid or an unloadable timeline stops at once', async () => {
  const dir = await film();
  const bad = await timeline(dir, 'export default {');
  const { errors } = await validate(dir, bad);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^\/.*timeline-\d+\.mjs could not be loaded: /);
  const empty = await scratch('nogrid-');
  assert.deepEqual(await validate(empty, FIXTURE), { errors: [`${join(empty, 'kit', 'grid.json')} is missing or not JSON: build the music bed first`], warnings: [] });
});

test('a .mjs timeline loads under a parent package.json with "type": "commonjs"', async () => {
  const parent = await scratch('walkthroughs-');
  await writeFile(join(parent, 'package.json'), JSON.stringify({ name: 'walkthroughs', type: 'commonjs' }));
  const dir = await film(parent);
  await copyFile(FIXTURE, join(dir, 'timeline.mjs'));
  assert.equal(execFileSync('node', [join(STUDIO, 'validate.mjs'), dir], { cwd: parent, encoding: 'utf8' }), 'OK\n');
  const json = JSON.parse(execFileSync('node', [join(STUDIO, 'timeline-json.mjs'), join(dir, 'timeline.mjs'), join(dir, 'kit', 'grid.json')], { cwd: parent, encoding: 'utf8' }));
  assert.deepEqual(json.shots.map((s) => s.type), ['hook', 'footage', 'chain', 'chapter', 'footage', 'end']);
  assert.deepEqual(json.resolved.cuts, [6, 8]);
});

test('the CLI exits 1 and prints each error on its own line', async () => {
  const dir = await film();
  const file = await timeline(dir, "export default { takes: {}, shots: [{ type: 'hook', at: 2 }] };");
  const r = spawnSync('node', [join(STUDIO, 'validate.mjs'), dir, '--timeline', file], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, [
    'error: shot 1 (hook at beat 2): the first shot must start at beat 0',
    'error: shot 1 (hook at beat 2): a hook is at most 2 bars (8 beats); this one runs 22',
    'error: exactly one shot needs payoff: true (found 0)',
    '',
  ].join('\n'));
});

test('a chain key with dur 0 is an error: its dur is a settle time', async () => {
  const dir = await film();
  const src = (await import('node:fs')).readFileSync(FIXTURE, 'utf8').replace("{ at: 8.5, on: 'tile-files', max: 2.4 }", "{ at: 8.5, on: 'tile-files', max: 2.4, dur: 0 }");
  assert.deepEqual((await validate(dir, await timeline(dir, src))).errors, [
    'shot 3 (chain at beat 8): path key 2: dur is the time this chain key takes to settle and must be above 0; for a cut, use a footage shot',
  ]);
});

test('the grid must give beat, bar, bars and drop_bar, which checks.py needs too', async () => {
  const dir = await film();
  const { bar, ...rest } = GRID;
  await writeFile(join(dir, 'kit', 'grid.json'), JSON.stringify(rest));
  assert.deepEqual((await validate(dir, FIXTURE)).errors, ['kit/grid.json needs numbers for beat, bar, bars and drop_bar']);
});
