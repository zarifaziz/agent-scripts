import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHUNK, packTake, unpacker, countFrames } from '../frames.mjs';
import { openEngine, capturer } from '../render.mjs';
import { makeFixture } from './fixture.mjs';
import { scratch } from './scratch.mjs';

const STUDIO = dirname(dirname(fileURLToPath(import.meta.url)));
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
// Chromium leaves its own folders in TMPDIR when it is killed; only ours count here.
const decodedIn = async (dir) => (await readdir(dir)).filter((f) => f.startsWith('product-video-frames-'));
const name = (n) => `f_${String(n).padStart(6, '0')}.jpg`;
let JPEG_FILM, PACKED_FILM;

before(async () => {
  const dir = await scratch('frames-');
  JPEG_FILM = await makeFixture(join(dir, 'jpeg'));
  PACKED_FILM = join(dir, 'packed');
  await cp(JPEG_FILM, PACKED_FILM, { recursive: true });
  await packTake(join(PACKED_FILM, 'rec', 'app'));
});

// A take of n small JPEGs, picture k a flat grey two levels from its neighbours (so each is told
// apart after compression), at uneven times, with the last picture listed again at the end as record does.
async function greyTake(n) {
  const dir = join(await scratch('frames-take-'), 'rec', 'grey');
  await mkdir(dir, { recursive: true });
  const r = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `nullsrc=s=64x48:r=30:d=${n / 30}`,
    '-vf', 'geq=lum=20+2*mod(N\\,100):cb=128:cr=128', '-q:v', '2', join(dir, 'f_%06d.jpg')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  let t = 0;
  const frames = Array.from({ length: n }, (_, k) => {
    const f = { file: name(k + 1), t: +t.toFixed(4) };
    t += [0.0167, 0.0349, 0.4, 0.0166][k % 4];
    return f;
  });
  frames.push({ file: frames.at(-1).file, t: +(t + 2).toFixed(4) });
  await writeFile(join(dir, 'frames.json'), JSON.stringify({ count: frames.length, duration: frames.at(-1).t, viewport: { width: 64, height: 48 }, frames }));
  return { dir, frames };
}

const level = (file) => {
  const raw = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 }).stdout;
  return raw.reduce((a, b) => a + b, 0) / raw.length;
};

test('pack: one video frame per distinct picture, in order, times kept, JPEGs gone', async () => {
  const { dir, frames } = await greyTake(5);
  assert.deepEqual(await packTake(dir), { packed: true, frames: 5 });
  assert.deepEqual((await readdir(dir)).sort(), ['frames.json', 'frames.mp4']);
  assert.equal(countFrames(join(dir, 'frames.mp4')), 5);
  const meta = await readJson(join(dir, 'frames.json'));
  assert.deepEqual(meta, {
    count: 6, duration: frames.at(-1).t, viewport: { width: 64, height: 48 }, video: { file: 'frames.mp4', fps: 30 },
    frames: [
      { file: name(1), t: 0, i: 0 }, { file: name(2), t: 0.0167, i: 1 }, { file: name(3), t: 0.0516, i: 2 },
      { file: name(4), t: 0.4516, i: 3 }, { file: name(5), t: 0.4682, i: 4 }, { file: name(5), t: 2.4849, i: 4 },
    ],
  });
});

test('unpacker: frame i of the video is the i-th picture, across chunk edges, whatever its time', async () => {
  const n = 2 * CHUNK + 10;
  const { dir } = await greyTake(n);
  const picks = [0, 1, CHUNK - 1, CHUNK, CHUNK + 1, 2 * CHUNK, n - 1];
  const want = picks.map((k) => level(join(dir, name(k + 1))));
  await packTake(dir);
  const frames = unpacker({ root: await scratch('frames-root-') });
  try {
    await frames.frame(dir, name(1));
    const decoded = () => readdir(join(frames.folder(), '0'));
    assert.equal((await decoded()).length, CHUNK, 'one chunk decoded for one frame');
    for (const [j, k] of picks.entries()) {
      const got = level(await frames.frame(dir, name(k + 1)));
      assert.ok(Math.abs(got - want[j]) < 1, `picture ${k}: grey ${got}, not ${want[j]}`);
    }
    assert.equal((await decoded()).length, n);
  } finally { frames.cleanup(); }
});

test('unpacker: a JPEG take, an unknown frame and a folder with no take are not its business', async () => {
  const frames = unpacker();
  assert.equal(await frames.frame(join(JPEG_FILM, 'rec', 'app'), name(1)), null);
  assert.equal(await frames.frame(join(PACKED_FILM, 'rec', 'app'), 'f_999999.jpg'), null);
  assert.equal(await frames.frame(join(PACKED_FILM, 'kit'), name(1)), null);
  assert.equal(frames.folder(), null, 'nothing decoded, no folder made');
});

test('unpacker: cleanup and process exit delete the decoded frames', async () => {
  const root = await scratch('frames-root-');
  const frames = unpacker({ root });
  await frames.frame(join(PACKED_FILM, 'rec', 'app'), name(1));
  assert.equal((await readdir(root)).length, 1);
  frames.cleanup();
  assert.deepEqual(await readdir(root), []);
  const child = spawnSync('node', ['--input-type=module', '-e', `
    import { unpacker } from ${JSON.stringify(join(STUDIO, 'frames.mjs'))};
    const f = unpacker({ root: ${JSON.stringify(root)} });
    await f.frame(${JSON.stringify(join(PACKED_FILM, 'rec', 'app'))}, 'f_000001.jpg');
    process.exit(3);`], { encoding: 'utf8' });
  assert.equal(child.status, 3, child.stderr);
  assert.deepEqual(await readdir(root), []);
});

test('pack: a take packed already only loses the JPEGs a stopped pack left', async () => {
  const { dir } = await greyTake(3);
  const left = await readFile(join(dir, name(2)));
  await packTake(dir);
  const meta = await readFile(join(dir, 'frames.json'), 'utf8');
  await writeFile(join(dir, name(2)), left);
  assert.deepEqual(await packTake(dir), { packed: false, frames: 3 });
  assert.deepEqual((await readdir(dir)).sort(), ['frames.json', 'frames.mp4']);
  assert.equal(await readFile(join(dir, 'frames.json'), 'utf8'), meta);
});

test('pack: a missing JPEG or a failed encode keeps the take as it was', async () => {
  const { dir } = await greyTake(3);
  const before = await readFile(join(dir, 'frames.json'), 'utf8');
  await rm(join(dir, name(2)));
  await assert.rejects(packTake(dir), { message: `${join(dir, name(2))} is missing, so the take cannot be packed` });
  await writeFile(join(dir, name(2)), 'not a jpeg');
  await assert.rejects(packTake(dir), /ffmpeg could not encode the frames|has 2 frames, not 3/);
  assert.deepEqual((await readdir(dir)).sort(), [name(1), name(2), name(3), 'frames.json']);
  assert.equal(await readFile(join(dir, 'frames.json'), 'utf8'), before);
});

const ssim = (a, b) => {
  const r = spawnSync('ffmpeg', ['-i', a, '-i', b, '-lavfi', 'ssim', '-f', 'null', '-'], { encoding: 'utf8' });
  return Number(r.stderr.match(/All:([\d.]+)/)[1]);
};

test('a packed take renders like its JPEGs, and the same on a second seek', async () => {
  const dir = await scratch('frames-stills-');
  for (const [film, tag] of [[JPEG_FILM, 'jpeg'], [PACKED_FILM, 'packed']]) {
    const engine = await openEngine({ film, timeline: join(film, 'timeline.mjs') });
    try {
      const { capture, errors } = capturer(engine, { twice: true });
      for (const t of [3, 5.2, 9]) await writeFile(join(dir, `${tag}-${t}.png`), await capture(t));
      assert.deepEqual([...engine.errors, ...errors], []);
    } finally { await engine.close(); }
  }
  for (const t of [3, 5.2, 9]) {
    const s = ssim(join(dir, `jpeg-${t}.png`), join(dir, `packed-${t}.png`));
    assert.ok(s > 0.999, `the still at ${t} s: SSIM ${s}`);
  }
});

function renderChild(args, tmp) {
  const child = spawn('node', ['render.mjs', '--film', PACKED_FILM, ...args], { cwd: STUDIO, env: { ...process.env, TMPDIR: tmp } });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  const exited = new Promise((ok) => child.on('exit', (code) => ok({ code, stdout, stderr })));
  return { child, exited, output: () => stdout };
}

test('a render of a packed take, part of the film, deletes the decoded frames when it ends', async () => {
  const dir = await scratch('frames-render-');
  await mkdir(join(dir, 'tmp'));
  const { exited } = renderChild(['--from', '4', '--to', '6', '--out', join(dir, 'part.mp4')], join(dir, 'tmp'));
  const r = await exited;
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /wrote .*part\.mp4: 60 frames/);
  assert.deepEqual(await readdir(join(dir, 'tmp')), []);
});

test('a render of a packed take that is stopped or fails deletes the decoded frames', { timeout: 240000 }, async () => {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const dir = await scratch('frames-kill-');
    await mkdir(join(dir, 'tmp'));
    const { child, exited, output } = renderChild(['--out', join(dir, 'film.mp4')], join(dir, 'tmp'));
    let ended = null;
    exited.then((r) => { ended = r; });
    while (!output().includes('frame 150/')) {
      if (ended) assert.fail(`the render ended before frame 150 (exit ${ended.code}): ${ended.stderr}`);
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal((await decodedIn(join(dir, 'tmp'))).length, 1, signal);
    child.kill(signal);
    assert.notEqual((await exited).code, 0, signal);
    assert.deepEqual(await decodedIn(join(dir, 'tmp')), [], signal);
  }
  // A render that fails on its own: an ffprobe that counts one frame in the written film.
  const dir = await scratch('frames-fail-');
  await mkdir(join(dir, 'tmp'));
  await mkdir(join(dir, 'bin'));
  const real = spawnSync('which', ['ffprobe'], { encoding: 'utf8' }).stdout.trim();
  await writeFile(join(dir, 'bin', 'ffprobe'), `#!/bin/sh\ncase "$*" in *count_frames*) echo 1;; *) exec ${real} "$@";; esac\n`, { mode: 0o755 });
  const child = spawn('node', ['render.mjs', '--film', PACKED_FILM, '--out', join(dir, 'film.mp4')],
    { cwd: STUDIO, env: { ...process.env, TMPDIR: join(dir, 'tmp'), PATH: `${join(dir, 'bin')}:${process.env.PATH}` } });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  assert.equal(await new Promise((ok) => child.on('exit', ok)), 1);
  assert.match(stderr, /has 1 frames/);
  assert.deepEqual(await decodedIn(join(dir, 'tmp')), []);
});

test('record.mjs pack packs an older take, and says so when it is packed already', async () => {
  const film = await scratch('frames-cli-');
  await cp(join(JPEG_FILM, 'rec'), join(film, 'rec'), { recursive: true });
  const run = (...args) => spawnSync('node', ['record.mjs', film, 'pack', ...args], { cwd: STUDIO, encoding: 'utf8' });
  assert.deepEqual([run('app').stdout, run('app').stdout], ['rec/app: packed 80 frames into frames.mp4\n', 'rec/app: already packed\n']);
  assert.equal(run('gone').stderr, 'there is no take rec/gone to pack\n');
  assert.equal(existsSync(join(film, 'rec', 'app', name(1))), false);
});
