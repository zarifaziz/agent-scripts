import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { download, problem } from '../tracks.mjs';
import { scratch } from './scratch.mjs';

let SERVER, BASE, MP3, TRACK;

before(async () => {
  const dir = await scratch('tracks-src-');
  spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=220:d=2', join(dir, 'tone.mp3')]);
  MP3 = await readFile(join(dir, 'tone.mp3'));
  spawnSync('ffmpeg', ['-v', 'error', '-i', join(dir, 'tone.mp3'), '-ar', '44100', '-ac', '2', join(dir, 'tone.wav')]);
  const duration = Number.parseFloat(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', join(dir, 'tone.wav')], { encoding: 'utf8' }).stdout);
  SERVER = createServer((req, res) => {
    if (req.url === '/tone.mp3') { res.writeHead(200); return res.end(MP3); }
    if (req.url === '/other.mp3') { res.writeHead(200); return res.end(Buffer.from('a different file')); }
    res.writeHead(404); res.end();
  });
  await new Promise((ok) => SERVER.listen(0, '127.0.0.1', ok));
  BASE = `http://127.0.0.1:${SERVER.address().port}`;
  TRACK = { id: 'tone', url: `${BASE}/tone.mp3`, mp3_sha256: createHash('sha256').update(MP3).digest('hex'), duration };
});
after(() => SERVER.close());

test('a download that matches tracks.json is kept and converted', async () => {
  const dir = await scratch('tracks-');
  assert.equal(await problem(TRACK, dir), 'is not downloaded');
  await download(TRACK, dir);
  assert.deepEqual((await readdir(dir)).sort(), ['tone.mp3', 'tone.wav']);
  assert.equal(await problem(TRACK, dir), null);
});

test('a download that is not the measured file is refused, and nothing is left behind', async () => {
  const dir = await scratch('tracks-');
  await assert.rejects(download({ ...TRACK, url: `${BASE}/other.mp3` }, dir),
    { message: `tone: the download is not the file tracks.json was measured on (sha256 ${createHash('sha256').update('a different file').digest('hex')}): the track has changed upstream, so measure it again with analyze.py or pick another` });
  assert.deepEqual(await readdir(dir), []);
});

test('a half-written file never passes as a track', async () => {
  const dir = await scratch('tracks-');
  await download(TRACK, dir);
  // a truncated wav is caught by its length
  await writeFile(join(dir, 'tone.wav'), (await readFile(join(dir, 'tone.wav'))).subarray(0, 50000));
  assert.match(await problem(TRACK, dir), /^is cut short \(0\.\d+ s of 2(\.\d+)? s\)$/);
  await download(TRACK, dir);
  assert.equal(await problem(TRACK, dir), null, 'the next download converts it again');
  await writeFile(join(dir, 'tone.mp3'), MP3.subarray(0, 1000));
  assert.equal(await problem(TRACK, dir), 'is not the file tracks.json was measured on');
  await download(TRACK, dir);
  assert.equal(await problem(TRACK, dir), null, 'and downloads it again');
});
