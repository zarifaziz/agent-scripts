// Turns a screen recording (QuickTime .mov, or any video ffmpeg reads) into a take the studio
// can use: frames at 30 fps in one video (frames.mp4, see frames.mjs), frames.json and an
// events.json for marks.
//
//   node import.mjs <film> <screen.mov> --take <name> [--out <dir>] [--replace]
//
// Writes <film>/<out>/<name>/ (out is rec unless --out names another). A recording 2560 px wide
// or more is taken to be a Retina capture: its viewport, the CSS size that timeline rects use,
// is the video size divided by 2. Then run regions.py on the moments that matter.
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FPS, VIDEO, packVideo } from './frames.mjs';

function probe(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', file], { encoding: 'utf8' });
  if (r.error?.code === 'ENOENT') throw new Error('ffprobe is not installed: install ffmpeg (brew install ffmpeg), which includes it');
  const stream = r.status === 0 ? JSON.parse(r.stdout).streams?.[0] : null;
  if (!stream) throw new Error(`${file} has no video ffmpeg can read: ${(r.stderr || 'no video stream').trim()}`);
  return { width: stream.width, height: stream.height };
}

export async function importTake(film, video, take, { out = 'rec', replace = false } = {}) {
  if (!existsSync(video)) throw new Error(`there is no ${video}`);
  if (!take) throw new Error('name the take: --take <name>');
  const { width, height } = probe(video);
  const scale = width >= 2560 ? 2 : 1;
  const viewport = { width: Math.round(width / scale), height: Math.round(height / scale) };
  const dir = join(film, out, take);
  if (existsSync(dir)) {
    if (!replace) throw new Error(`${out}/${take} already holds a take: pass --replace to import over it`);
    // A recorded take killed mid-way: its restore.json is the only record of what to put back.
    const left = join(dir, 'restore.json');
    if (existsSync(left) && !JSON.parse(await readFile(left, 'utf8')).restored) {
      throw new Error(`${out}/${take} holds a take whose settings were not put back: run node record.mjs ${film} restore ${take} --out ${out} first`);
    }
    await rm(dir, { recursive: true, force: true });
  }
  await mkdir(dir, { recursive: true });
  // H.264 needs even sides: an odd recording loses its last row or column.
  const frames = await packVideo(video, dir, `fps=${FPS},crop=trunc(iw/2)*2:trunc(ih/2)*2`);
  await writeFile(join(dir, 'frames.json'), JSON.stringify({ count: frames.length, duration: frames.at(-1).t, viewport, video: { file: VIDEO, fps: FPS }, frames }));
  await writeFile(join(dir, 'events.json'), JSON.stringify({ scene: take, source: basename(video), viewport, frameScale: scale, events: [], marks: {} }, null, 1));
  return { dir, count: frames.length, viewport, scale };
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const take = flag('take'), out = flag('out') ?? 'rec';
  const replace = args.includes('--replace');
  const [film, video] = args.filter((a) => a !== '--replace');
  if (!film || !video) throw new Error('usage: node import.mjs <film> <screen.mov> --take <name> [--out <dir>] [--replace]');
  const r = await importTake(resolve(film), resolve(video), take, { out, replace });
  console.log(`${out}/${take}: ${r.count} frames at ${FPS} fps, viewport ${r.viewport.width}x${r.viewport.height} (scale ${r.scale})`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
