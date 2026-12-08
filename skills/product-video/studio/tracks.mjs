// The music tracks on disk: downloaded, checked against tracks.json, converted to wav.
//
//   node tracks.mjs download <tracks.json> <dir>     fetch what is missing or wrong; print each
//   node tracks.mjs check <tracks.json> <dir>        print each track that is missing or wrong; exit 1 if any
//
// Every number in tracks.json was measured on one file, so a download must match its sha256. Files are
// written under a temporary name and renamed, so a killed run leaves no half file that looks whole.
import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const sha256 = async (file) => createHash('sha256').update(await readFile(file)).digest('hex');

function seconds(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8' });
  return Number.parseFloat(r.stdout);
}

// What is wrong with one track on disk, or null.
export async function problem(track, dir) {
  const mp3 = join(dir, `${track.id}.mp3`), wav = join(dir, `${track.id}.wav`);
  if (!existsSync(mp3) || !existsSync(wav)) return 'is not downloaded';
  if ((await sha256(mp3)) !== track.mp3_sha256) return 'is not the file tracks.json was measured on';
  const got = seconds(wav);
  if (!(Math.abs(got - track.duration) < 0.05)) return `is cut short (${Number.isFinite(got) ? got.toFixed(2) : 'no'} s of ${track.duration} s)`;
  return null;
}

export async function download(track, dir) {
  const mp3 = join(dir, `${track.id}.mp3`), wav = join(dir, `${track.id}.wav`);
  await mkdir(dir, { recursive: true });
  if (!existsSync(mp3) || (await sha256(mp3)) !== track.mp3_sha256) {
    const res = await fetch(track.url);
    if (!res.ok) throw new Error(`${track.id}: ${track.url} answered ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    const got = createHash('sha256').update(bytes).digest('hex');
    if (got !== track.mp3_sha256) throw new Error(`${track.id}: the download is not the file tracks.json was measured on (sha256 ${got}): the track has changed upstream, so measure it again with analyze.py or pick another`);
    await writeFile(`${mp3}.part`, bytes);
    await rename(`${mp3}.part`, mp3);
    await rm(wav, { force: true });
  }
  if (!existsSync(wav) || !(Math.abs(seconds(wav) - track.duration) < 0.05)) {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', mp3, '-ar', '44100', '-ac', '2', '-f', 'wav', `${wav}.part`], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`${track.id}: ffmpeg could not convert it: ${r.stderr.trim()}`);
    await rename(`${wav}.part`, wav);
  }
}

async function main() {
  const [command, list, dir] = process.argv.slice(2);
  if (!['download', 'check'].includes(command) || !list || !dir) throw new Error('usage: node tracks.mjs download|check <tracks.json> <dir>');
  const { tracks } = JSON.parse(await readFile(list, 'utf8'));
  let bad = 0;
  for (const track of tracks) {
    if (command === 'download') {
      if (!(await problem(track, dir))) continue;
      console.log(`downloading ${track.id}`);
      await download(track, dir);
    } else {
      const why = await problem(track, dir);
      if (why) { console.log(`track ${track.id} ${why}`); bad++; }
    }
  }
  if (bad) process.exitCode = 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
