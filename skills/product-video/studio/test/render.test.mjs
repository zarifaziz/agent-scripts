import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, readdir, symlink } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, openEngine, capturer, lengthError } from '../render.mjs';
import { makeFixture, GRID } from './fixture.mjs';
import { scratch } from './scratch.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const STUDIO = dirname(HERE);
let FILM, SOURCE;

before(async () => {
  const parent = await scratch('walkthroughs-');
  // narrated-walkthrough's setup leaves this above every film folder
  await writeFile(join(parent, 'package.json'), JSON.stringify({ name: 'walkthroughs', type: 'commonjs' }));
  FILM = await makeFixture(join(parent, 'fixture'));
  SOURCE = await readFile(join(FILM, 'timeline.mjs'), 'utf8');
});

// Every engine a test opens is closed at the end, even when its test fails half way.
const OPEN = new Set();
async function open(options) {
  const e = await openEngine(options);
  const close = e.close;
  e.close = async () => { if (OPEN.delete(e)) await close(); };
  OPEN.add(e);
  return e;
}
after(() => Promise.all([...OPEN].map((e) => e.close())));

let n = 0;
async function variant(from, to) {
  assert.ok(SOURCE.includes(from), `fixture timeline has ${from}`);
  const file = join(FILM, `variant-${n++}.mjs`);
  await writeFile(file, SOURCE.replace(from, to));
  return file;
}
const render = (...args) => spawnSync('node', [join(STUDIO, 'render.mjs'), '--film', FILM, ...args], { encoding: 'utf8' });

test('fonts are byte-identical to the pinned files', async () => {
  const sums = {};
  for (const f of (await readdir(join(STUDIO, 'fonts'))).sort()) {
    sums[f] = createHash('sha256').update(await readFile(join(STUDIO, 'fonts', f))).digest('hex');
  }
  assert.deepEqual(sums, {
    'InstrumentSerif-Italic.ttf': '08939b8bdf534afec24ae0ef5e03f948940cd9a8fe08e7fecbad040e62327385',
    'Inter.ttf': '29160a80ff49ddcab2c97711247e08b1fab27a484a329ce8b813d820dc559031',
    'OFL-InstrumentSerif.txt': '129ed7618959716959f2941fdd5b49e0ad6e6c1d78726761786a00253d865521',
    'OFL-Inter.txt': '5b9321a4298cfeb6b34354164a1c3afc3db114569984c502b9b35d988fd58c57',
  });
});

test('the server: two roots, /timeline.mjs, JavaScript types, nothing outside', async () => {
  const server = await serve({ film: FILM, timeline: join(FILM, 'timeline.mjs') });
  const get = async (path) => {
    const r = await fetch(`http://127.0.0.1:${server.port}${path}`);
    return [path, r.status, r.headers.get('content-type')];
  };
  try {
    assert.deepEqual(await Promise.all(['/timeline.mjs', '/studio/engine.mjs', '/studio/engine.html', '/studio/fonts/Inter.ttf',
      '/film/kit/grid.json', '/film/rec/app/f_000001.jpg', '/film/kit/logos/chat.svg', '/studio/../package.json', '/film/%2e%2e/package.json', '/elsewhere'].map(get)), [
      ['/timeline.mjs', 200, 'text/javascript'],
      ['/studio/engine.mjs', 200, 'text/javascript'],
      ['/studio/engine.html', 200, 'text/html'],
      ['/studio/fonts/Inter.ttf', 200, 'font/ttf'],
      ['/film/kit/grid.json', 200, 'application/json'],
      ['/film/rec/app/f_000001.jpg', 200, 'image/jpeg'],
      ['/film/kit/logos/chat.svg', 200, 'image/svg+xml'],
      ['/studio/../package.json', 404, null],
      ['/film/%2e%2e/package.json', 404, null],
      ['/elsewhere', 404, null],
    ]);
  } finally { server.close(); }
});

test('the engine reports its film in both formats', async () => {
  for (const format of ['16:9', '1:1']) {
    const e = await open({ film: FILM, timeline: join(FILM, 'timeline.mjs'), format });
    await e.close();
    assert.deepEqual(e.info, {
      format, width: format === '16:9' ? 1920 : 1080, height: 1080, fps: 30,
      duration: 12, bar: 2, bars: 6, payoff: [8, 10], beat: 0.5,
    });
    assert.deepEqual(e.errors, []);
  }
});

test('the card: hidden in the hook, up for footage, gone after the fall, a hook still keeps it up', async () => {
  const visibility = async (timeline, times) => {
    const e = await open({ film: FILM, timeline });
    const out = [];
    for (const t of times) {
      await e.page.evaluate((t) => window.seek(t), t);
      out.push([t, await e.page.evaluate(() => getComputedStyle(document.getElementById('card')).visibility)]);
    }
    await e.close();
    return out;
  };
  assert.deepEqual(await visibility(join(FILM, 'timeline.mjs'), [1, 2.1, 6.5, 7.1, 9]), [[1, 'hidden'], [2.1, 'visible'], [6.5, 'visible'], [7.1, 'hidden'], [9, 'visible']]);
  const still = await variant("{ type: 'hook', at: 0, lines: [", "{ type: 'hook', at: 0, still: { take: 'app', src: 1.0, rect: [0, 0, 1600, 1000] }, lines: [");
  assert.deepEqual(await visibility(still, [0, 1]), [[0, 'visible'], [1, 'visible']]);
});

test('line fit: a word wider than the column stops the render', async () => {
  const file = await variant("'Turn tools *on* or off.', beats: [5, 5.25, 5.5, 5.75, 6]", "'Turn *Supercalifragilisticexpialidocious* off.'");
  const r = render('--timeline', file, '--stills', '3', '--out', join(FILM, 'out-wide'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^page error: line "Turn \*Supercalifragilisticexpialidocious\* off\.": the word "Supercalifragilisticexpialidocious" is \d+ px wide, but the 16:9 headline space is 640 px wide\. Shorten the word or lower the line's scale\.\n$/);
});

test('line fit: a line taller than the 1:1 headline band stops the render', async () => {
  const file = await variant("'Turn tools *on* or off.', beats: [5, 5.25, 5.5, 5.75, 6]", "'Turn every one of your tools *on* or off whenever you need to, for everyone on the team, today and tomorrow.', step: 0.12, scale: 1.4");
  const r = render('--timeline', file, '--format', '1:1', '--stills', '3', '--out', join(FILM, 'out-tall'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^page error: line "Turn every one .* and tomorrow\." is \d+ px tall from y -?\d+, but the 1:1 headline space runs from y 60 to 300\. Shorten the line or lower its scale\.\n$/);
});

test('stills: one per bar plus the payoff, each identical on a second seek', async () => {
  const out = join(FILM, 'out-stills');
  const r = render('--format', '1:1', '--stills', 'bars', '--twice', '--out', out);
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, `wrote 7 stills and sheet.png to ${join(out, 'stills')} (each identical on a second seek)\n`);
  assert.deepEqual((await readdir(join(out, 'stills'))).sort(),
    ['bar-01.png', 'bar-02.png', 'bar-03.png', 'bar-04.png', 'bar-05.png', 'bar-06.png', 'payoff.png', 'sheet.png']);
});

test('render refuses an invalid timeline before opening the engine', async () => {
  const file = await variant("{ type: 'chapter', at: 12,", "{ type: 'chapter', at: 13,");
  const r = render('--timeline', file, '--stills', '1', '--out', join(FILM, 'out-invalid'));
  assert.equal(r.status, 1);
  assert.equal(r.stderr, [
    'error: shot 4 (chapter at beat 13): a chapter holds at least 1 bar (4 beats); this one runs 3',
    '',
  ].join('\n'));
});

test('--twice fails a frame that depends on the seek before it', async () => {
  const e = await open({ film: FILM, timeline: join(FILM, 'timeline.mjs') });
  // A deliberate fault: the stage shifts by an amount set by the previous seek.
  await e.page.evaluate(() => {
    const seek = window.seek;
    let last = 0;
    window.seek = async (t) => { await seek(t); document.getElementById('stage').style.transform = `translateX(${(last * 7) % 40}px)`; last = t; };
  });
  const { capture, errors } = capturer(e, { twice: true });
  for (const t of [1, 3, 5]) await capture(t);
  await e.close();
  assert.deepEqual(errors, [1, 3, 5].map((t) => `the frame at ${t.toFixed(3)} s is different on a second seek: something in it depends on the frames before it`));
});

for (const format of ['16:9', '1:1']) {
  test(`--twice passes every frame of the fixture film in ${format}`, async () => {
    const out = join(FILM, `twice-${format.replace(':', 'x')}.mp4`);
    const r = render('--format', format, '--twice', '--out', out);
    assert.equal(r.stderr, '');
    assert.equal(r.status, 0);
  });
}

test('seek reads no layout: heights are measured once when the engine starts', async () => {
  const e = await open({ film: FILM, timeline: join(FILM, 'timeline.mjs') });
  const reads = await e.page.evaluate(async () => {
    const get = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight').get;
    let n = 0;
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { get() { n++; return get.call(this); }, configurable: true });
    for (const t of [0.5, 2.5, 5, 10.5, 11.5]) await window.seek(t);
    return n;
  });
  await e.close();
  assert.equal(reads, 0);
});

test('a camera value that is not a number is a page error, not a blank frame', async () => {
  const file = await variant("{ at: 4, rect: FULL },", "{ at: 4, rect: [0, 0, 'wide', 1000] },");
  const e = await open({ film: FILM, timeline: file });
  const { capture } = capturer(e);
  await assert.rejects(capture(2.5), /the camera at 2\.500 s is not a number \(shot 2, footage at beat 4\): check its rects, marks and durs/);
  await e.close();
});

test('line visibility and word exit follow look.json: shown 0.2 s early, gone 0.4 s late, exit over 0.32 s', async () => {
  const e = await open({ film: FILM, timeline: join(FILM, 'timeline.mjs') });
  const state = async (t) => {
    await e.page.evaluate((t) => window.seek(t), t);
    return e.page.evaluate(() => {
      const el = [...document.querySelectorAll('.hl')].find((h) => h.textContent.startsWith('Turn tools'));
      return [el.style.visibility, el.querySelector('.w > span').style.transform];
    });
  };
  // "Turn" rises on beat 5 (2.5 s); the line leaves on beat 8 (4.0 s). The word box is 78 px,
  // so the 135% rise is 105 px, and halfway through the exit easeIn(0.5) = 1/8 of it is 13 px.
  const got = [];
  for (const t of [2.29, 2.31, 2.5, 4.16, 4.32, 4.39, 4.41]) got.push([t, ...(await state(t))]);
  await e.close();
  assert.deepEqual(got, [
    [2.29, 'hidden', 'translateY(105px)'],
    [2.31, 'visible', 'translateY(105px)'],
    [2.5, 'visible', 'translateY(105px)'],
    [4.16, 'visible', 'translateY(-13px)'],
    [4.32, 'visible', 'translateY(-105px)'],
    [4.39, 'visible', 'translateY(-105px)'],
    [4.41, 'hidden', 'translateY(-105px)'],
  ]);
});

test('a music bed shorter than the film fails before rendering', async () => {
  const dir = await scratch('short-bed-');
  await mkdir(join(dir, 'kit'));
  for (const f of ['rec', 'timeline.mjs']) await symlink(join(FILM, f), join(dir, f));
  for (const f of ['grid.json', 'logos']) await symlink(join(FILM, 'kit', f), join(dir, 'kit', f));
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', join(FILM, 'kit', 'music.wav'), '-t', '9', join(dir, 'kit', 'music.wav')]);
  const r = spawnSync('node', [join(STUDIO, 'render.mjs'), '--film', dir, '--out', join(dir, 'film.mp4')], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, `${join(dir, 'kit', 'music.wav')} is 9.00 s, but the film needs 12.00 s: build the music bed for the whole grid\n`);
});

test('lengthError counts the frames really written', async () => {
  const dir = await scratch('length-');
  const file = join(dir, 'cut.mp4');
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=white:s=64x64:r=30:d=9', '-pix_fmt', 'yuv420p', file]);
  assert.equal(lengthError(file, 360, 30), `${file} has 270 frames (9.00 s), not 360 (12.00 s): is kit/music.wav shorter than the film?`);
  assert.equal(lengthError(file, 270, 30), null);
});

test('--stills rejects anything that is not a number of seconds', async () => {
  const r = render('--stills', '1,abc', '--out', join(FILM, 'out-abc'));
  assert.equal(r.status, 1);
  assert.equal(r.stderr, '--stills takes "bars" or seconds like 10,61.9; "abc" is not a number\n');
});

test('a film cut short while writing fails on its real frame count', async () => {
  // A 9 s bed, with an ffprobe in front of the real one that reports it as 12 s: the bed
  // check passes, -shortest cuts the video to 9 s and the one frame of padding, and only the written
  // frame count shows it.
  const dir = await scratch('cut-bed-');
  await mkdir(join(dir, 'kit'));
  await mkdir(join(dir, 'bin'));
  for (const f of ['rec', 'timeline.mjs']) await symlink(join(FILM, f), join(dir, f));
  for (const f of ['grid.json', 'logos']) await symlink(join(FILM, 'kit', f), join(dir, 'kit', f));
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', join(FILM, 'kit', 'music.wav'), '-t', '9', join(dir, 'kit', 'music.wav')]);
  const real = spawnSync('which', ['ffprobe'], { encoding: 'utf8' }).stdout.trim();
  await writeFile(join(dir, 'bin', 'ffprobe'), `#!/bin/sh\ncase "$*" in *format=duration*) echo 12.000000;; *) exec ${real} "$@";; esac\n`, { mode: 0o755 });
  const out = join(dir, 'film.mp4');
  const r = spawnSync('node', [join(STUDIO, 'render.mjs'), '--film', dir, '--out', out],
    { encoding: 'utf8', env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}` } });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, `${out} has 271 frames (9.03 s), not 360 (12.00 s): is kit/music.wav shorter than the film?\n`);
});

test('a grid that is not a whole number of frames renders to its nearest frame, the last one kept', async () => {
  // 24 beats of 0.4995 s are 11.988 s, 359.64 frames at 30 fps: the film is 360 frames, its last
  // starting 21 ms before the music ends and running 12 ms past it. The bed swells, as music does: the
  // fixture's steady tone has no loudness range, so loudnorm normalises it dynamically, which pads the
  // audio and hides a dropped last frame.
  const dir = await scratch('fractional-');
  await mkdir(join(dir, 'kit'));
  for (const f of ['rec', 'timeline.mjs']) await symlink(join(FILM, f), join(dir, f));
  await symlink(join(FILM, 'kit', 'logos'), join(dir, 'kit', 'logos'));
  const grid = { ...GRID, beat: 0.4995, bar: 1.998, duration: 11.988, drop: 7.992 };
  await writeFile(join(dir, 'kit', 'grid.json'), JSON.stringify(grid, null, 1));
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i',
    `aevalsrc='(0.1+0.025*t)*sin(2*PI*220*t)*(0.6+0.4*exp(-8*mod(t\\,0.5)))':s=48000:d=${grid.duration}`, '-ac', '2', join(dir, 'kit', 'music.wav')]);
  const out = join(dir, 'film.mp4');
  const r = spawnSync('node', [join(STUDIO, 'render.mjs'), '--film', dir, '--out', out], { encoding: 'utf8' });
  const streams = spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,nb_read_frames,duration',
    '-of', 'compact=p=0', out], { encoding: 'utf8' }).stdout;
  assert.deepEqual({ status: r.status, stderr: r.stderr, wrote: r.stdout.split('\n').filter((l) => l.startsWith('wrote')), streams }, {
    status: 0,
    stderr: '',
    wrote: [`wrote ${out}: 360 frames, 11.99s, loudness in -17.88 LUFS -> -14`],
    streams: 'codec_type=video|duration=12.000000|nb_read_frames=360\ncodec_type=audio|duration=12.000000|nb_read_frames=563\n',
  });
});

test('a missing or failing ffprobe gives a plain error', async () => {
  const dir = await scratch('no-ffprobe-');
  await mkdir(join(dir, 'bin'));
  await writeFile(join(dir, 'bin', 'ffprobe'), '#!/bin/sh\necho boom >&2\nexit 1\n', { mode: 0o755 });
  const run = (path) => spawnSync(process.execPath, [join(STUDIO, 'render.mjs'), '--film', FILM, '--out', join(dir, 'film.mp4')],
    { encoding: 'utf8', env: { ...process.env, PATH: path } });
  const failing = run(`${join(dir, 'bin')}:${process.env.PATH}`);
  assert.equal(failing.status, 1);
  assert.equal(failing.stderr, `ffprobe failed on ${join(FILM, 'kit', 'music.wav')}: boom\n`);
  const missing = run(join(dir, 'empty'));
  assert.equal(missing.status, 1);
  assert.equal(missing.stderr, 'ffprobe is not installed: install ffmpeg (brew install ffmpeg), which includes it\n');
});
