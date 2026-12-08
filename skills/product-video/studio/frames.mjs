// A take's frames kept as one video, and read back as frame files while a render runs.
//
// pack: frames.mp4 holds each distinct picture of frames.json once, in order, as video frame i
// at a nominal 30 fps. The screencast's frames come at uneven times, so the video's own clock
// means nothing: frames.json keeps every frame's real time t, its file name and its index i.
// Then the JPEGs go. A screen changes little from frame to frame, so the video is about a
// two-hundredth of the JPEGs (one take of 3,235 frames: 1.5 GB -> 6.3 MB) and
// decodes to SSIM 0.9998 against them. The JPEGs are 4:2:0 full range, and so is the video.
//
// unpacker: a request for a frame file that is not on disk, in a take folder with frames.mp4,
// decodes the CHUNK frames holding it into a temporary folder and serves it from there. A chunk
// costs about 0.2 s of ffmpeg start and seek, so small chunks keep a stills pass quick. Only the
// stretches a render shows are decoded. The folder goes when the render closes, or when the
// process exits however it ends.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const VIDEO = 'frames.mp4';
export const FPS = 30;
export const CHUNK = 30;
export const ENCODE = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-pix_fmt', 'yuvj420p'];

export function countFrames(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8' });
  if (r.error?.code === 'ENOENT') throw new Error('ffprobe is not installed: install ffmpeg (brew install ffmpeg), which includes it');
  return Number(r.stdout.trim());
}

const pad = (i) => String(i).padStart(6, '0');

async function writeJson(file, value) {
  await writeFile(`${file}.tmp`, JSON.stringify(value));
  await rename(`${file}.tmp`, file);
}

// Feeds the JPEGs to ffmpeg one after another, so frame i of the video is the i-th file
// whatever the files are called.
async function encode(files, out) {
  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    ...ENCODE, '-f', 'mp4', out], { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  ff.stderr.on('data', (d) => { stderr += d; });
  const closed = new Promise((ok, no) => { ff.on('close', ok); ff.on('error', no); });
  ff.stdin.on('error', () => {});
  for (const file of files) {
    if (!ff.stdin.write(await readFile(file))) await Promise.race([new Promise((r) => ff.stdin.once('drain', r)), closed]);
  }
  ff.stdin.end();
  if ((await closed) !== 0) throw new Error(`ffmpeg could not encode the frames: ${stderr.trim()}`);
}

async function dropJpegs(dir, frames) {
  for (const file of new Set(frames.map((f) => f.file))) await rm(join(dir, file), { force: true });
}

// Packs one take folder. A take packed already only loses any JPEGs a stopped pack left behind.
export async function packTake(dir) {
  const meta = JSON.parse(await readFile(join(dir, 'frames.json'), 'utf8'));
  if (meta.video) {
    await dropJpegs(dir, meta.frames);
    return { packed: false, frames: new Set(meta.frames.map((f) => f.i)).size };
  }
  const index = new Map();
  for (const f of meta.frames) if (!index.has(f.file)) index.set(f.file, index.size);
  const files = [...index.keys()].map((f) => join(dir, f));
  const missing = files.find((f) => !existsSync(f));
  if (missing) throw new Error(`${missing} is missing, so the take cannot be packed`);
  const tmp = join(dir, `${VIDEO}.tmp`);
  try {
    await encode(files, tmp);
    const got = countFrames(tmp);
    if (got !== files.length) throw new Error(`the packed video has ${got} frames, not ${files.length}: the JPEGs are kept`);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
  await rename(tmp, join(dir, VIDEO));
  await writeJson(join(dir, 'frames.json'), { ...meta, video: { file: VIDEO, fps: FPS }, frames: meta.frames.map((f) => ({ ...f, i: index.get(f.file) })) });
  await dropJpegs(dir, meta.frames);
  return { packed: true, frames: files.length };
}

// Encodes a screen recording straight to a packed take, at FPS: no JPEGs on the way.
export async function packVideo(source, dir, vf) {
  const tmp = join(dir, `${VIDEO}.tmp`);
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', source, '-vf', vf, '-an', ...ENCODE, '-f', 'mp4', tmp], { encoding: 'utf8' });
  if (r.status !== 0) { await rm(tmp, { force: true }); throw new Error(`ffmpeg could not read the frames of ${source}: ${r.stderr.trim()}`); }
  const count = countFrames(tmp);
  await rename(tmp, join(dir, VIDEO));
  return Array.from({ length: count }, (_, i) => ({ file: `f_${pad(i + 1)}.jpg`, t: +(i / FPS).toFixed(4), i }));
}

export function unpacker({ root = tmpdir() } = {}) {
  let folder = null;
  const takes = new Map(), chunks = new Map();
  const cleanup = () => {
    if (folder) rmSync(folder, { recursive: true, force: true });
    folder = null;
    takes.clear();
    chunks.clear();
    process.off('exit', cleanup);
  };

  async function take(dir) {
    if (!takes.has(dir)) {
      const slot = String(takes.size);
      takes.set(dir, readFile(join(dir, 'frames.json'), 'utf8').then((text) => {
        const meta = JSON.parse(text);
        if (!meta.video) return null;
        const count = new Set(meta.frames.map((f) => f.i)).size;
        return { video: join(dir, meta.video.file), fps: meta.video.fps, count, slot, index: new Map(meta.frames.map((f) => [f.file, f.i])) };
      }).catch(() => null));
    }
    return takes.get(dir);
  }

  function extract(t, k) {
    const start = k * CHUNK, n = Math.min(CHUNK, t.count - start), out = join(folder, t.slot);
    // Half a frame early: the first frame whose time is at or after that is frame `start`.
    const seek = start > 0 ? ['-ss', ((start - 0.5) / t.fps).toFixed(6)] : [];
    return mkdir(out, { recursive: true }).then(() => new Promise((ok, no) => {
      const ff = spawn('ffmpeg', ['-v', 'error', '-y', ...seek, '-i', t.video, '-frames:v', String(n), '-q:v', '2', '-start_number', String(start), join(out, '%06d.jpg')], { stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      ff.stderr.on('data', (d) => { stderr += d; });
      ff.on('error', no);
      ff.on('close', (code) => (code === 0 && existsSync(join(out, `${pad(start + n - 1)}.jpg`)) ? ok() : no(new Error(`ffmpeg could not decode frames ${start}-${start + n - 1} of ${t.video}: ${stderr.trim()}`))));
    }));
  }

  // The path of a decoded frame file, or null when dir holds no packed take with that file.
  async function frame(dir, file) {
    const t = await take(dir);
    const i = t?.index.get(file);
    if (i === undefined) return null;
    if (!folder) {
      folder = mkdtempSync(join(root, 'product-video-frames-'));
      process.on('exit', cleanup);
    }
    const key = `${t.slot}/${Math.floor(i / CHUNK)}`;
    if (!chunks.has(key)) chunks.set(key, extract(t, Math.floor(i / CHUNK)).catch((e) => { chunks.delete(key); throw e; }));
    await chunks.get(key);
    return join(folder, t.slot, `${pad(i)}.jpg`);
  }

  return { frame, cleanup, folder: () => folder };
}
