// Renders a film with engine.html to an mp4, or to stills.
//
//   node render.mjs --film <dir>                          the film -> <dir>/out/film-16x9.mp4
//     --timeline <path>                                   default <dir>/timeline.mjs
//     --format 16:9|1:1                                   default 16:9
//     --out <file>                                        the mp4 (with --stills: the folder for stills/)
//     --stills bars                                       one still per bar (mid-bar) + the payoff
//     --stills 10,61.9,70                                 stills at these seconds
//     --twice                                             seek every frame a second time; any difference fails
//     --from 55 --to 66                                   a range in seconds, for quick looks
//
// Stills go to <out>/stills/ (default <dir>/out/film-16x9/stills/) with sheet.png tiling them.
// A small server serves /studio/* from this folder, /film/* from the film folder and
// /timeline.mjs from --timeline. A take packed into frames.mp4 has its frames decoded on request
// into a temporary folder, deleted when the render ends (frames.mjs). Each frame: seek(t) in
// headless Chromium, screenshot PNG, pipe to ffmpeg. Audio: kit/music.wav normalised to -14 LUFS (two-pass loudnorm), AAC. A film with
// `say` lines mixes in each clip from <film>/.voice/ (voice.mjs) at its shot's start, ducks the music
// 10 dB under speech, and writes the lines as an .srt beside the mp4.
// Any page error (a line that does not fit included) fails the render.
import { createServer } from 'node:http';
import { existsSync, realpathSync, rmSync } from 'node:fs';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { basename, extname, join, dirname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validate } from './validate.mjs';
import { clipName, sayLines } from './voice.mjs';
import { tmpdir } from 'node:os';
import { chromium } from './playwright.mjs';
import { unpacker } from './frames.mjs';

const STUDIO = dirname(fileURLToPath(import.meta.url));

const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ttf': 'font/ttf',
};

// An error thrown in the page, without Playwright's prefix and call log.
const pageMessage = (e) => e.message.replace(/^page\.evaluate: (Error: )?/, '').split('\n')[0];

function inside(root, rel) {
  const p = resolve(root, `.${rel}`);
  return p === root || p.startsWith(root + sep) ? p : null;
}

export function serve({ film, timeline }) {
  const filmDir = resolve(film), timelineFile = resolve(timeline);
  const route = (path) => {
    if (path === '/timeline.mjs') return timelineFile;
    if (path.startsWith('/studio/')) return inside(STUDIO, path.slice('/studio'.length));
    if (path.startsWith('/film/')) return inside(filmDir, path.slice('/film'.length));
    return null;
  };
  const frames = unpacker();
  const server = createServer(async (req, res) => {
    try {
      const p = route(decodeURIComponent(new URL(req.url, 'http://x').pathname));
      if (!p) throw new Error('outside');
      const body = await readFile(p).catch(async (e) => {
        const decoded = e.code === 'ENOENT' && await frames.frame(dirname(p), basename(p));
        if (!decoded) throw e;
        return readFile(decoded);
      });
      res.writeHead(200, { 'content-type': TYPES[extname(p)] ?? 'application/octet-stream' });
      res.end(body);
    } catch (e) {
      if (e.code !== 'ENOENT' && e.message !== 'outside') console.error(e.message);
      res.writeHead(404); res.end();
    }
  });
  const close = () => { server.close(); frames.cleanup(); };
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ port: server.address().port, close })));
}

// Opens engine.html for one format. errors collects page errors as they happen.
export async function openEngine({ film, timeline, format = '16:9' }) {
  const server = await serve({ film, timeline });
  // Partial raster redraws only the changed part of a tile, so the card's rounded edge
  // could differ by a few levels depending on the frame before; a full raster cannot.
  const browser = await chromium.launch({ args: ['--disable-partial-raster'] });
  const errors = [];
  const close = async () => { await browser.close(); server.close(); };
  try {
    const look = JSON.parse(await readFile(join(STUDIO, 'look.json'), 'utf8'));
    const layout = look.formats[format];
    if (!layout) throw new Error(`unknown format "${format}": use ${Object.keys(look.formats).join(' or ')}`);
    const page = await browser.newPage({ viewport: { width: layout.width, height: layout.height }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.port}/studio/engine.html?format=${encodeURIComponent(format)}`);
    const info = await page.evaluate(() => window.ready).catch((e) => { throw new Error(pageMessage(e)); });
    // The first screenshot of a page can rasterise the words differently from every
    // later one; take it here so no frame of the film is that first screenshot.
    await page.screenshot({ type: 'png' });
    return { page, info, errors, close };
  } catch (e) {
    await close();
    throw e;
  }
}

// Captures frames from an open engine. With twice, each frame is captured again after a
// seek to a far-away time, so a frame that depends on the seek before it differs and fails.
export function capturer({ page, info }, { twice = false } = {}) {
  const errors = [];
  const seek = (t) => page.evaluate((t) => window.seek(t), t);
  let previous = 0;
  async function capture(t) {
    await seek(t);
    const png = await page.screenshot({ type: 'png' });
    if (twice) {
      let away = (t + info.duration / 2) % info.duration;
      if (Math.abs(away - previous) < info.beat) away = (away + info.duration / 4) % info.duration;
      await seek(away);
      await seek(t);
      const again = await page.screenshot({ type: 'png' });
      if (!png.equals(again)) errors.push(`the frame at ${t.toFixed(3)} s is different on a second seek: something in it depends on the frames before it`);
    }
    previous = t;
    return png;
  }
  return { capture, errors };
}

function probe(file, entries, extra = []) {
  const r = spawnSync('ffprobe', ['-v', 'error', ...extra, '-show_entries', entries, '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8' });
  if (r.error?.code === 'ENOENT') throw new Error('ffprobe is not installed: install ffmpeg (brew install ffmpeg), which includes it');
  if (r.error || r.status !== 0 || !r.stdout.trim()) throw new Error(`ffprobe failed on ${file}: ${(r.stderr || r.error?.message || 'no output').trim()}`);
  return r.stdout.trim();
}

// The frames really in the written file; ffmpeg's -shortest cuts the video to a short music bed.
export function frameCount(file) {
  return Number(probe(file, 'stream=nb_read_frames', ['-count_frames', '-select_streams', 'v:0']));
}

export function lengthError(file, want, fps) {
  const got = frameCount(file);
  return got === want ? null : `${file} has ${got} frames (${(got / fps).toFixed(2)} s), not ${want} (${(want / fps).toFixed(2)} s): is kit/music.wav shorter than the film?`;
}

export const DUCK_DB = -10;
const DUCK_IN = 0.15, DUCK_OUT = 0.3; // seconds: the music dips just before a line and comes back after it

// Each voice line in [from, to): its clip, and where it starts and ends in the rendered piece.
export async function voiceCues(film, timeline, beat, from, to) {
  if (!sayLines(timeline).length) return [];
  const lengths = JSON.parse(await readFile(join(film, '.voice', 'lengths.json'), 'utf8').catch(() => 'null'));
  if (!lengths) throw new Error('the timeline has say lines but .voice/lengths.json is missing: run voice.mjs first');
  return timeline.shots.filter((s) => typeof s.say === 'string' && s.say.trim()).map((s) => {
    const file = join(film, '.voice', clipName(s.say));
    if (lengths[s.say] === undefined || !existsSync(file)) throw new Error(`no voice clip for "${s.say}": run voice.mjs`);
    const start = s.at * beat - from;
    return { text: s.say, file, start, end: Math.min(start + lengths[s.say], to - from) };
  }).filter((c) => c.start >= 0 && c.start < to - from);
}

// The music gain at time t: 1, dipping to DUCK_DB under each cue, never further where two cues' ramps
// overlap (the lowest gain wins, not their product). An ffmpeg expression.
export function duckExpression(cues) {
  const g = (1 - 10 ** (DUCK_DB / 20)).toFixed(6);
  const gains = cues.map((c) => `(1-${g}*clip(min((t-${(c.start - DUCK_IN).toFixed(3)})/${DUCK_IN},(${(c.end + DUCK_OUT).toFixed(3)}-t)/${DUCK_OUT}),0,1))`);
  return gains.reduce((a, b) => `min(${a},${b})`, gains.shift() ?? '1');
}

// The music bed (from..to) with the voice clips on it, as one wav to normalise and encode.
export function mixVoice(music, cues, from, to, file) {
  const inputs = ['-ss', String(from), '-t', String(to - from), '-i', music, ...cues.flatMap((c) => ['-i', c.file])];
  const graph = [`[0:a]aresample=48000,aformat=channel_layouts=stereo,volume='${duckExpression(cues)}':eval=frame[m]`,
    ...cues.map((c, i) => `[${i + 1}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${Math.round(c.start * 1000)}:all=1[v${i}]`),
    `[m]${cues.map((_, i) => `[v${i}]`).join('')}amix=inputs=${cues.length + 1}:normalize=0:duration=first[out]`].join(';');
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...inputs, '-filter_complex', graph, '-map', '[out]', file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg could not mix the voice: ${r.stderr.trim()}`);
}

const srtTime = (s) => {
  const ms = Math.round(s * 1000), pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
};
export const srt = (cues) => cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n');

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const fail = (msg) => { console.error(msg); process.exit(1); };
const tag = (format) => format.replace(':', 'x');

function sheet(files, out, { width, height }) {
  const cols = Math.min(4, files.length), w = 480, h = Math.round((height / width) * w);
  const inputs = files.flatMap((f) => ['-i', f]);
  const scaled = files.map((_, i) => `[${i}]scale=${w}:${h}[s${i}]`).join(';');
  const layout = files.map((_, i) => `${(i % cols) * (w + 4)}_${Math.floor(i / cols) * (h + 4)}`).join('|');
  const graph = files.length === 1 ? `[0]scale=${w}:${h}`
    : `${scaled};${files.map((_, i) => `[s${i}]`).join('')}xstack=inputs=${files.length}:layout=${layout}:fill=white`;
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...inputs, '-filter_complex', graph, '-frames:v', '1', out], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`could not tile the stills: ${r.stderr}`);
}

async function main() {
  const film = arg('film');
  if (!film) fail('usage: node render.mjs --film <film folder> [--timeline <path>] [--format 16:9|1:1] [--out <file>] [--stills bars|<s,s,…>] [--twice] [--from <s> --to <s>]');
  const timeline = resolve(arg('timeline', join(film, 'timeline.mjs')));
  const format = arg('format', '16:9');
  const twice = process.argv.includes('--twice');
  const FPS = Number(arg('fps', 30));
  // Temporary files (decoded frames, the voice mix) go in 'exit' handlers. Playwright's own signal
  // handlers go when the browser closes, and Node's default signal exit skips 'exit' handlers, so
  // signals exit here.
  process.on('SIGINT', () => process.exit(130));
  process.on('SIGTERM', () => process.exit(143));
  process.on('SIGHUP', () => process.exit(129));

  const { errors, warnings } = await validate(film, timeline);
  for (const w of warnings) console.warn(`warning: ${w}`);
  if (errors.length) fail(errors.map((e) => `error: ${e}`).join('\n'));
  const tl = (await import(pathToFileURL(timeline).href)).default;
  if (tl.formats && !tl.formats.includes(format)) fail(`the timeline lists formats ${tl.formats.join(', ')}, not ${format}`);

  let engine;
  try { engine = await openEngine({ film, timeline, format }); } catch (e) { fail(`page error: ${e.message}`); }
  const { info, errors: pageErrors, close } = engine;
  const { capture: grab, errors: seekErrors } = capturer(engine, { twice });
  const capture = (t) => grab(t).catch(async (e) => { await close(); fail(`page error: ${pageMessage(e)}`); });
  const problems = () => [...pageErrors, ...seekErrors];

  const stills = arg('stills');
  if (stills) {
    const dir = resolve(arg('out', join(film, 'out', `film-${tag(format)}`)));
    await mkdir(join(dir, 'stills'), { recursive: true });
    const shots = stills === 'bars'
      ? Array.from({ length: info.bars }, (_, b) => [`bar-${String(b + 1).padStart(2, '0')}`, b * info.bar + info.bar / 2])
      : stills.split(',').map((s) => {
        if (s.trim() === '' || !Number.isFinite(Number(s))) fail(`--stills takes "bars" or seconds like 10,61.9; "${s}" is not a number`);
        return [`still-${s}`, Number(s)];
      });
    if (stills === 'bars' && info.payoff) shots.push(['payoff', info.payoff[1] - info.beat]);
    const files = [];
    for (const [name, t] of shots) {
      const file = join(dir, 'stills', `${name}.png`);
      await writeFile(file, await capture(t));
      files.push(file);
    }
    sheet(files, join(dir, 'stills', 'sheet.png'), info);
    await close();
    if (problems().length) fail(problems().map((e) => `page error: ${e}`).join('\n'));
    console.log(`wrote ${files.length} stills and sheet.png to ${join(dir, 'stills')}${twice ? ' (each identical on a second seek)' : ''}`);
    return;
  }

  const from = Number(arg('from', 0)), to = Math.min(Number(arg('to', info.duration)), info.duration);
  const out = resolve(arg('out', join(film, 'out', `film-${tag(format)}.mp4`)));
  const music = join(film, 'kit', 'music.wav');
  if (!(await stat(music).catch(() => null))) { await close(); fail(`${music} is missing: build the music bed first`); }
  const bed = Number(probe(music, 'format=duration'));
  if (bed < to - 0.5 / FPS) { await close(); fail(`${music} is ${bed.toFixed(2)} s, but the film needs ${to.toFixed(2)} s: build the music bed for the whole grid`); }
  await mkdir(dirname(out), { recursive: true });
  let cues;
  try { cues = await voiceCues(film, tl, info.beat, from, to); } catch (e) { await close(); fail(e.message); }
  // With a voice, the mix is made first and normalised as one; without, the bed is used as it is.
  let audio = music, audioFrom = from;
  if (cues.length) {
    audio = join(tmpdir(), `voice-mix-${process.pid}.wav`);
    // removed however the render ends, a failure included
    process.on('exit', () => rmSync(audio, { force: true }));
    mixVoice(music, cues, from, to, audio);
    audioFrom = 0;
  }
  // Pass 1: measure loudness of the section we will use.
  const meas = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(audioFrom), '-t', String(to - from), '-i', audio,
    '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const m = JSON.parse(meas.slice(meas.lastIndexOf('{'), meas.lastIndexOf('}') + 1));
  // The film is the whole number of frames nearest the grid, so its last frame can end up to half a frame
  // after the music (and the bed check lets the bed be half a frame short), where -shortest would drop it.
  // One frame of silence covers both; a shorter bed still cuts the video and fails the frame count below.
  // -t ends the audio with the last frame.
  const af = `loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true,aresample=48000,apad=pad_dur=${1 / FPS}`;
  const n = Math.round((to - from) * FPS);
  const ff = spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-',
    '-ss', String(audioFrom), '-t', String(to - from), '-i', audio,
    '-map', '0:v', '-map', '1:a', '-af', af,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-r', String(FPS),
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', '-shortest', '-t', String(n / FPS), out], { stdio: ['pipe', 'inherit', 'inherit'] });
  // ffmpeg may stop reading before the last frame (-shortest, when the bed is short), so a closed pipe ends the
  // writing and the frame count below says what went wrong, rather than an EPIPE.
  const closed = new Promise((r) => ff.on('close', r));
  let open = true;
  ff.stdin.on('error', (e) => { if (e.code === 'EPIPE') open = false; else throw e; });
  closed.then(() => { open = false; });
  const t0 = Date.now();
  for (let i = 0; i < n && open; i++) {
    const png = await capture(from + i / FPS);
    if (!ff.stdin.write(png)) await Promise.race([new Promise((r) => ff.stdin.once('drain', r)), closed]);
    if (i % 150 === 0) console.log(`frame ${i}/${n} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  }
  ff.stdin.end();
  const code = await closed;
  await close();
  if (code !== 0) fail(`ffmpeg failed writing ${out}`);
  if (problems().length) fail(problems().map((e) => `page error: ${e}`).join('\n'));
  const short = lengthError(out, n, FPS);
  if (short) fail(short);
  if (cues.length) await writeFile(out.replace(/\.mp4$/, '') + '.srt', srt(cues));
  console.log(`wrote ${out}: ${n} frames, ${(to - from).toFixed(2)}s, loudness in ${m.input_i} LUFS -> -14${cues.length ? `, ${cues.length} voice lines (music ducked ${DUCK_DB} dB under them), ${out.replace(/\.mp4$/, '')}.srt` : ''}`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main().catch((e) => fail(e.message));
