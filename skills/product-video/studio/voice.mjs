// Makes the voice clip for every `say` line of a timeline, and their lengths for validate.
//
//   node voice.mjs <film> [--timeline <path>]           default <film>/timeline.mjs
//
// Clips come from OpenAI text-to-speech and are cached in <film>/.voice/ by exact text (and
// model, voice and instructions), so a re-run only pays for changed lines. Writes
// <film>/.voice/lengths.json: { "<text>": seconds }. The key is OPENAI_API_KEY from
// ~/walkthroughs/.env (WALKTHROUGHS moves that folder), or from the environment when the file has
// none; it is never printed. The file wins because it holds the key the skill has the user save for
// these films, and a shell may have exported a different one.
import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTimeline } from './validate.mjs';

// Pinned rather than the alias: separate calls on the same snapshot sound like one speaker, and a
// silent model upgrade would change the voice halfway through a film.
export const VOICE = {
  model: 'gpt-4o-mini-tts-2025-12-15',
  voice: 'marin',
  instructions: 'Voice: calm, warm, confident product presenter. Pace: measured, slightly slower than conversation. ' +
    'Tone: clear and friendly, not salesy. Keep volume and energy the same on every line.',
};

export const clipName = (text) => `${createHash('sha256').update(JSON.stringify([VOICE.model, VOICE.voice, VOICE.instructions, text])).digest('hex').slice(0, 16)}.wav`;

export function sayLines(timeline) {
  return [...new Set(timeline.shots.filter((s) => typeof s.say === 'string' && s.say.trim()).map((s) => s.say))];
}

// The key and where it came from, so a turned-down key names the place to replace it.
async function apiKey() {
  const file = join(process.env.WALKTHROUGHS || join(homedir(), 'walkthroughs'), '.env');
  if (existsSync(file)) {
    for (const line of (await readFile(file, 'utf8')).split('\n')) {
      const m = line.match(/^\s*(?:export\s+)?OPENAI_API_KEY\s*=\s*["']?([^"'\s]+)/);
      if (m) return { key: m[1], from: file };
    }
  }
  if (process.env.OPENAI_API_KEY) return { key: process.env.OPENAI_API_KEY, from: 'the OPENAI_API_KEY environment variable' };
  throw new Error(`OPENAI_API_KEY is not set: put OPENAI_API_KEY=... in ${file}`);
}

function seconds(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8' });
  const s = Number.parseFloat(r.stdout);
  if (r.status !== 0 || !Number.isFinite(s)) throw new Error(`could not read the length of ${file}`);
  return +s.toFixed(3);
}

async function speak(text, file) {
  const base = process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1';
  const { key, from } = await apiKey();
  const res = await fetch(`${base}/audio/speech`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...VOICE, input: text, response_format: 'wav' }),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(res.status === 401 ? `OpenAI turned down the key in ${from}: ${detail}` : `OpenAI answered ${res.status} for "${text}": ${detail}`);
  }
  // a temporary name first: a clip cut off mid-download must never pass as cached
  await writeFile(`${file}.part`, Buffer.from(await res.arrayBuffer()));
  await rename(`${file}.part`, file);
}

export async function voice(film, timelinePath = join(film, 'timeline.mjs')) {
  const lines = sayLines(await loadTimeline(timelinePath));
  const dir = join(film, '.voice');
  await mkdir(dir, { recursive: true });
  const lengths = {}, made = [];
  for (const text of lines) {
    const file = join(dir, clipName(text));
    if (!existsSync(file)) { await speak(text, file); made.push(text); }
    lengths[text] = seconds(file);
  }
  await writeFile(join(dir, 'lengths.json'), JSON.stringify(lengths, null, 1));
  return { lengths, made };
}

async function main() {
  const args = process.argv.slice(2);
  const i = args.indexOf('--timeline');
  const timeline = i >= 0 ? args.splice(i, 2)[1] : undefined;
  if (!args[0]) throw new Error('usage: node voice.mjs <film> [--timeline <path>]');
  const film = resolve(args[0]);
  const { lengths, made } = await voice(film, timeline ? resolve(timeline) : undefined);
  const texts = Object.keys(lengths);
  if (!texts.length) return console.log('no say lines: nothing to voice');
  for (const text of texts) console.log(`${made.includes(text) ? 'made' : 'cached'} ${lengths[text].toFixed(2)} s  "${text}"`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
