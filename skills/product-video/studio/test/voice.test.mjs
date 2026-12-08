import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeFixture } from './fixture.mjs';
import { openEngine, duckExpression, srt, mixVoice, DUCK_DB } from '../render.mjs';
import { VOICE, clipName } from '../voice.mjs';
import { scratch } from './scratch.mjs';

const STUDIO = dirname(dirname(fileURLToPath(import.meta.url)));
const LINES = ['Then you ask.', 'And it answers.'];
let FILM, TTS, CLIP, HOME;

// A stand-in for OpenAI's speech endpoint: a 1.2 s 1 kHz tone for every line.
async function fakeTts() {
  const requests = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      requests.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
      if (req.headers.authorization !== 'Bearer test-key') { res.writeHead(401); return res.end('{"error":"bad key"}'); }
      res.writeHead(200, { 'content-type': 'audio/wav' });
      res.end(CLIP);
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { base: `http://127.0.0.1:${server.address().port}/v1`, requests, close: () => server.close() };
}

before(async () => {
  const dir = await scratch('voice-');
  HOME = join(dir, 'home');
  spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=1000:d=1.2:sample_rate=24000', join(dir, 'clip.wav')]);
  CLIP = await readFile(join(dir, 'clip.wav'));
  TTS = await fakeTts();
  FILM = await makeFixture(join(dir, 'film'));
  const timeline = (await readFile(join(FILM, 'timeline.mjs'), 'utf8'))
    .replace("{ type: 'chapter', at: 12,", `{ type: 'chapter', at: 12, say: '${LINES[0]}',`)
    .replace("{ type: 'footage', at: 16, take: 'app', payoff: true,", `{ type: 'footage', at: 16, take: 'app', payoff: true, say: '${LINES[1]}',`);
  await writeFile(join(FILM, 'timeline.mjs'), timeline);
});
after(() => TTS.close());

// Async, so the fake server in this process can answer while the child runs.
function node(args, env) {
  const child = spawn('node', args, { cwd: STUDIO, env: { ...process.env, OPENAI_BASE_URL: TTS.base, WALKTHROUGHS: HOME, ...env } });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  return new Promise((ok) => child.on('exit', (status) => ok({ status, stdout, stderr })));
}

test('voice makes a clip per say line with the pinned model, voice and instructions, then reuses it', async () => {
  const first = await node(['voice.mjs', FILM], { OPENAI_API_KEY: 'test-key' });
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.stdout, `made 1.20 s  "${LINES[0]}"\nmade 1.20 s  "${LINES[1]}"\n`);
  assert.deepEqual(TTS.requests.map((r) => [r.url, r.body]), LINES.map((input) => ['/v1/audio/speech', { ...VOICE, input, response_format: 'wav' }]));
  assert.deepEqual(JSON.parse(await readFile(join(FILM, '.voice', 'lengths.json'), 'utf8')), { [LINES[0]]: 1.2, [LINES[1]]: 1.2 });
  const again = await node(['voice.mjs', FILM], { OPENAI_API_KEY: 'test-key' });
  assert.equal(again.stdout, `cached 1.20 s  "${LINES[0]}"\ncached 1.20 s  "${LINES[1]}"\n`);
  assert.equal(TTS.requests.length, 2);
});

test('the key comes from ~/walkthroughs/.env, over one in the environment, and a bad key is named', async (t) => {
  t.after(() => rm(join(HOME, '.env'), { force: true }));
  const film = await makeFixture(await scratch('voice-key-'));
  await writeFile(join(film, 'timeline.mjs'), (await readFile(join(FILM, 'timeline.mjs'), 'utf8')).replace(LINES[0], 'A new line.'));
  const noKey = await node(['voice.mjs', film], { OPENAI_API_KEY: '' });
  assert.equal(noKey.stderr, `OPENAI_API_KEY is not set: put OPENAI_API_KEY=... in ${join(HOME, '.env')}\n`);
  const { mkdir } = await import('node:fs/promises');
  await mkdir(HOME, { recursive: true });
  await writeFile(join(HOME, '.env'), 'OTHER=1\nOPENAI_API_KEY="test-key"\n');
  const fromFile = await node(['voice.mjs', film], { OPENAI_API_KEY: '' });
  assert.equal(fromFile.status, 0, fromFile.stderr);
  assert.equal(TTS.requests.at(-1).auth, 'Bearer test-key');
  await writeFile(join(HOME, '.env'), 'OPENAI_API_KEY=wrong\n');
  const film2 = await makeFixture(await scratch('voice-bad-'));
  await writeFile(join(film2, 'timeline.mjs'), await readFile(join(film, 'timeline.mjs'), 'utf8'));
  // the environment's key is good, but the file's is the one used
  const bad = await node(['voice.mjs', film2], { OPENAI_API_KEY: 'test-key' });
  assert.equal(bad.status, 1);
  assert.equal(bad.stderr, `OpenAI turned down the key in ${join(HOME, '.env')}: {"error":"bad key"}\n`);
  const home = await scratch('voice-home-');
  const empty = await node(['voice.mjs', film2], { OPENAI_API_KEY: '', WALKTHROUGHS: '', HOME: home });
  assert.equal(empty.stderr, `OPENAI_API_KEY is not set: put OPENAI_API_KEY=... in ${join(home, 'walkthroughs', '.env')}\n`, 'an empty WALKTHROUGHS means ~/walkthroughs');
  const exported = await node(['voice.mjs', film2], { OPENAI_API_KEY: 'wrong', WALKTHROUGHS: '', HOME: home });
  assert.equal(exported.stderr, 'OpenAI turned down the key in the OPENAI_API_KEY environment variable: {"error":"bad key"}\n');
  assert.equal(bad.stdout.includes('wrong'), false);
});

test('the music dips 10 dB from just before each line to just after it', () => {
  assert.equal(DUCK_DB, -10);
  assert.equal(duckExpression([{ start: 6, end: 7.2 }, { start: 8.5, end: 9.7 }]),
    'min((1-0.683772*clip(min((t-5.850)/0.15,(7.500-t)/0.3),0,1)),(1-0.683772*clip(min((t-8.350)/0.15,(10.000-t)/0.3),0,1)))');
  assert.equal(duckExpression([]), '1');
});

test('srt cues', () => {
  assert.equal(srt([{ text: 'Then you ask.', start: 6, end: 7.2 }, { text: 'And it answers.', start: 8, end: 9.2 }]),
    '1\n00:00:06,000 --> 00:00:07,200\nThen you ask.\n\n2\n00:00:08,000 --> 00:00:09,200\nAnd it answers.\n');
});

test('a voiced film says "Narrated by an AI voice" on its hook and end card only; a silent one never does', async () => {
  const label = async (timeline, format) => {
    const e = await openEngine({ film: FILM, timeline, format });
    const out = [];
    for (const t of [1, 5, 9, 11]) {
      await e.page.evaluate((t) => window.seek(t), t);
      out.push(await e.page.evaluate(() => { const el = document.getElementById('ai-voice'); return el ? `${el.style.visibility} ${el.textContent}` : 'none'; }));
    }
    await e.close();
    return out;
  };
  for (const format of ['16:9', '1:1']) {
    assert.deepEqual(await label(join(FILM, 'timeline.mjs'), format),
      ['visible Narrated by an AI voice', 'hidden Narrated by an AI voice', 'hidden Narrated by an AI voice', 'visible Narrated by an AI voice']);
  }
  const silent = join(FILM, 'silent.mjs');
  await writeFile(silent, (await readFile(join(STUDIO, 'test', 'fixture', 'timeline.mjs'), 'utf8')));
  assert.deepEqual(await label(silent, '16:9'), ['none', 'none', 'none', 'none']);
});

// Mean amplitude of one frequency in [a, b) seconds of mono 48 kHz samples.
function tone(samples, hz, a, b) {
  let re = 0, im = 0;
  const i0 = Math.round(a * 48000), i1 = Math.round(b * 48000);
  for (let i = i0; i < i1; i++) { const w = (2 * Math.PI * hz * i) / 48000; re += samples[i] * Math.cos(w); im += samples[i] * Math.sin(w); }
  return (2 * Math.hypot(re, im)) / (i1 - i0);
}

test('a voiced render: the clips play at their shots, the music ducks 10 dB under them, and the .srt matches', async () => {
  const out = join(FILM, 'voiced.mp4');
  const r = await node(['render.mjs', '--film', FILM, '--out', out]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout.trim().split('\n').at(-1), /, 2 voice lines \(music ducked -10 dB under them\), .*voiced\.srt$/);
  // the chapter's line starts at beat 12 = 6.0 s, the payoff's at beat 16 = 8.0 s; each clip is 1.2 s
  assert.equal(await readFile(join(FILM, 'voiced.srt'), 'utf8'),
    `1\n00:00:06,000 --> 00:00:07,200\n${LINES[0]}\n\n2\n00:00:08,000 --> 00:00:09,200\n${LINES[1]}\n`);
  const pcm = spawnSync('ffmpeg', ['-v', 'error', '-i', out, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 26 }).stdout;
  const samples = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
  // whole beats (the music swells on each beat): 4.5-5.0 s is plain music, 6.5-7.0 s is under the first line
  const db = 20 * Math.log10(tone(samples, 220, 6.5, 7.0) / tone(samples, 220, 4.5, 5.0));
  assert.ok(Math.abs(db - DUCK_DB) < 1, `the music under the line is ${db.toFixed(2)} dB, not ${DUCK_DB}`);
  assert.ok(tone(samples, 1000, 6.5, 7.0) > 20 * tone(samples, 1000, 4.5, 5.0), 'the first clip plays at 6 s');
  assert.ok(tone(samples, 1000, 8.5, 9.0) > 20 * tone(samples, 1000, 4.5, 5.0), 'the second clip plays at 8 s');
  const loud = spawnSync('ffmpeg', ['-hide_banner', '-i', out, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const lufs = Number.parseFloat(loud.slice(loud.lastIndexOf('I:') + 2));
  assert.ok(Math.abs(lufs + 14) <= 0.5, `${lufs} LUFS`);
});

test('a voiced film without its clips stops before rendering', async () => {
  const film = await makeFixture(await scratch('voice-none-'));
  await writeFile(join(film, 'timeline.mjs'), await readFile(join(FILM, 'timeline.mjs'), 'utf8'));
  const r = await node(['render.mjs', '--film', film, '--out', join(film, 'x.mp4')]);
  assert.equal(r.status, 1);
  assert.equal(r.stderr, 'error: some shots have a say line but .voice/lengths.json is missing: run voice.mjs first\n');
});

test('clip names depend on the exact text and the voice settings', () => {
  assert.notEqual(clipName('Then you ask.'), clipName('Then you ask'));
  assert.match(clipName('Then you ask.'), /^[0-9a-f]{16}\.wav$/);
});

test('two lines close together never push the music below the duck', async () => {
  const dir = await scratch('duck-');
  spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=220:d=4:sample_rate=48000', '-ac', '2', join(dir, 'music.wav')]);
  spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '0.5', join(dir, 'quiet.wav')]);
  const cues = [{ file: join(dir, 'quiet.wav'), start: 1.0, end: 1.5 }, { file: join(dir, 'quiet.wav'), start: 1.6, end: 2.1 }];
  mixVoice(join(dir, 'music.wav'), cues, 0, 4, join(dir, 'mix.wav'));
  const pcm = spawnSync('ffmpeg', ['-v', 'error', '-i', join(dir, 'mix.wav'), '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 26 }).stdout;
  const samples = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
  const full = tone(samples, 220, 3.0, 3.5);
  let lowest = Infinity;
  for (let t = 0.9; t < 2.3; t += 1 / 220) lowest = Math.min(lowest, 20 * Math.log10(tone(samples, 220, t, t + 5 / 220) / full));
  assert.ok(lowest > DUCK_DB - 0.5, `the music fell to ${lowest.toFixed(2)} dB between the lines`);
  assert.ok(lowest < DUCK_DB + 0.5, `the music only dipped to ${lowest.toFixed(2)} dB under the lines`);
});

test('a failed render leaves no .srt and no temporary mix', async () => {
  await node(['voice.mjs', FILM], { OPENAI_API_KEY: 'test-key' });
  const dir = await scratch('voice-fail-');
  await mkdir(join(dir, 'kit'));
  await mkdir(join(dir, 'bin'));
  await mkdir(join(dir, 'tmp'));
  for (const f of ['rec', 'timeline.mjs', '.voice']) await symlink(join(FILM, f), join(dir, f));
  for (const f of ['grid.json', 'logos']) await symlink(join(FILM, 'kit', f), join(dir, 'kit', f));
  spawnSync('ffmpeg', ['-v', 'error', '-i', join(FILM, 'kit', 'music.wav'), '-t', '9', join(dir, 'kit', 'music.wav')]);
  // an ffprobe that calls the 9 s bed 12 s: the render runs, then fails on its frame count
  const real = spawnSync('which', ['ffprobe'], { encoding: 'utf8' }).stdout.trim();
  await writeFile(join(dir, 'bin', 'ffprobe'), `#!/bin/sh\ncase "$*" in *format=duration*) echo 12.000000;; *) exec ${real} "$@";; esac\n`, { mode: 0o755 });
  const out = join(dir, 'film.mp4');
  const r = await node(['render.mjs', '--film', dir, '--out', out], { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, TMPDIR: join(dir, 'tmp') });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /has 271 frames/);
  assert.deepEqual((await readdir(dir)).filter((f) => f.endsWith('.srt')), []);
  assert.deepEqual(await readdir(join(dir, 'tmp')), []);
});

test('Ctrl-C or a kill during a voiced render removes the temporary mix', async () => {
  await node(['voice.mjs', FILM], { OPENAI_API_KEY: 'test-key' });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const dir = await scratch('voice-int-');
    await mkdir(join(dir, 'tmp'));
    const child = spawn('node', ['render.mjs', '--film', FILM, '--out', join(dir, 'film.mp4')],
      { cwd: STUDIO, env: { ...process.env, WALKTHROUGHS: HOME, TMPDIR: join(dir, 'tmp') } });
    const exited = new Promise((ok) => child.on('exit', (code) => ok(code)));
    await new Promise((ok) => child.stdout.on('data', (d) => { if (String(d).includes('frame 0/')) ok(); }));
    assert.equal((await readdir(join(dir, 'tmp'))).filter((f) => f.startsWith('voice-mix-')).length, 1);
    child.kill(signal);
    assert.notEqual(await exited, 0, signal);
    assert.deepEqual(await readdir(join(dir, 'tmp')), [], signal);
  }
});

test('a signal after the browser has closed still removes the temporary mix', async () => {
  await node(['voice.mjs', FILM], { OPENAI_API_KEY: 'test-key' });
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
    const dir = await scratch('voice-late-');
    await mkdir(join(dir, 'tmp'));
    await mkdir(join(dir, 'bin'));
    // an ffprobe that says when the frame count starts (after the browser has closed), then takes a while
    const real = spawnSync('which', ['ffprobe'], { encoding: 'utf8' }).stdout.trim();
    await writeFile(join(dir, 'bin', 'ffprobe'), `#!/bin/sh\ncase "$*" in *count_frames*) touch ${join(dir, 'counting')}; sleep 2;; esac\nexec ${real} "$@"\n`, { mode: 0o755 });
    const child = spawn('node', ['render.mjs', '--film', FILM, '--out', join(dir, 'film.mp4')],
      { cwd: STUDIO, env: { ...process.env, WALKTHROUGHS: HOME, TMPDIR: join(dir, 'tmp'), PATH: `${join(dir, 'bin')}:${process.env.PATH}` } });
    const exited = new Promise((ok) => child.on('exit', (c, s) => ok({ code: c, signal: s })));
    while (!existsSync(join(dir, 'counting'))) await new Promise((r) => setTimeout(r, 50));
    child.kill(signal);
    assert.deepEqual(await exited, { code, signal: null }, signal);
    assert.deepEqual(await readdir(join(dir, 'tmp')), [], signal);
  }
});

test('an ffmpeg that stops reading frames early ends in the frame count, not EPIPE', async () => {
  await node(['voice.mjs', FILM], { OPENAI_API_KEY: 'test-key' });
  const dir = await scratch('voice-epipe-');
  await mkdir(join(dir, 'bin'));
  // the encoder reads only the first 3 MB of frames, then the pipe closes under the render
  const real = spawnSync('which', ['ffmpeg'], { encoding: 'utf8' }).stdout.trim();
  await writeFile(join(dir, 'bin', 'ffmpeg'), `#!/bin/sh\ncase "$*" in *image2pipe*) head -c 3000000 | ${real} "$@";; *) exec ${real} "$@";; esac\n`, { mode: 0o755 });
  const r = await node(['render.mjs', '--film', FILM, '--out', join(dir, 'film.mp4')], { PATH: `${join(dir, 'bin')}:${process.env.PATH}` });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /film\.mp4 has \d+ frames \([\d.]+ s\), not 360 \(12\.00 s\)/);
});

test('a run killed while writing a clip leaves nothing the next run takes as cached', async () => {
  const dir = await scratch('voice-kill-');
  const film = await makeFixture(join(dir, 'film'));
  await writeFile(join(film, 'timeline.mjs'), await readFile(join(FILM, 'timeline.mjs'), 'utf8'));
  // the first clip write puts down half its bytes, then the process dies
  const kill = join(dir, 'kill.mjs');
  await writeFile(kill, `import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
const write = fs.writeFile;
fs.writeFile = async (file, data, ...rest) => {
  if (!String(file).includes('.wav')) return write(file, data, ...rest);
  await write(file, data.subarray(0, data.length >> 1), ...rest);
  process.exit(9);
};
syncBuiltinESMExports();
`);
  const killed = await node(['--import', kill, 'voice.mjs', film], { OPENAI_API_KEY: 'test-key' });
  assert.equal(killed.status, 9);
  const again = await node(['voice.mjs', film], { OPENAI_API_KEY: 'test-key' });
  assert.equal(again.status, 0, again.stderr);
  assert.equal(again.stdout, `made 1.20 s  "${LINES[0]}"\nmade 1.20 s  "${LINES[1]}"\n`);
  assert.deepEqual(await readFile(join(film, '.voice', clipName(LINES[0]))), CLIP);
});
