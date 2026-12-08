// Checks a timeline before any render and prints every problem in plain words.
//
//   node validate.mjs <film> [--timeline <path>]       default <film>/timeline.mjs
//
// Exit 0 with "OK" when there are no errors (warnings may still print), 1 otherwise.
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SHOT_TYPES, FORMATS, parseLine, shotLines, sourceRange } from './engine.mjs';

// ffmpeg turns down the voice mix's duck expression from 96 lines on; 90 leaves room
const MAX_SAY = 90;
const FIELDS = {
  hook: ['type', 'at', 'lines', 'line', 'still', 'say'],
  footage: ['type', 'at', 'take', 'line', 'play', 'camera', 'payoff', 'say'],
  chain: ['type', 'at', 'take', 'line', 'play', 'path', 'payoff', 'say'],
  chapter: ['type', 'at', 'line', 'say'],
  end: ['type', 'at', 'line', 'logos', 'say'],
};
const LINE_FIELDS = ['text', 'at', 'beats', 'step', 'out', 'scale'];
const KEY_FIELDS = { camera: ['at', 'rect', 'on', 'pad', 'max', 'dur', 'ease'], path: ['at', 'rect', 'on', 'pad', 'max', 'dur'] };

const num = (x) => typeof x === 'number' && Number.isFinite(x);
const halfBeat = (b) => Number.isInteger(b * 2);
const exists = async (p) => !!(await stat(p).catch(() => null));
const readJson = async (p) => JSON.parse(await readFile(p, 'utf8'));

export async function loadTimeline(path) {
  return (await import(pathToFileURL(resolve(path)).href)).default;
}

export async function validate(film, timelinePath = join(film, 'timeline.mjs')) {
  const errors = [], warnings = [];
  let tl;
  try { tl = await loadTimeline(timelinePath); } catch (e) {
    return { errors: [`${timelinePath} could not be loaded: ${e.message.split('\n')[0]}`], warnings };
  }
  if (!tl || typeof tl !== 'object') return { errors: [`${timelinePath} must "export default" an object with takes and shots`], warnings };

  let grid;
  try { grid = await readJson(join(film, 'kit', 'grid.json')); } catch {
    return { errors: [`${join(film, 'kit', 'grid.json')} is missing or not JSON: build the music bed first`], warnings };
  }
  if (![grid.beat, grid.bar, grid.bars, grid.drop_bar].every(num)) errors.push('kit/grid.json needs numbers for beat, bar, bars and drop_bar');
  const sec = (b) => b * grid.beat, total = grid.bars * 4;

  for (const k of Object.keys(tl)) if (!['takes', 'formats', 'shots', 'holds'].includes(k)) errors.push(`the timeline has an unknown field "${k}" (fields: takes, formats, shots, holds)`);
  if (tl.formats !== undefined && (!Array.isArray(tl.formats) || !tl.formats.length || tl.formats.some((f) => !FORMATS.includes(f)))) {
    errors.push(`formats must be a list of ${FORMATS.map((f) => `'${f}'`).join(' and/or ')}`);
  }

  const takes = {};
  for (const [name, dir] of Object.entries(tl.takes ?? {})) {
    try {
      const frames = await readJson(join(film, dir, 'frames.json'));
      const events = await readJson(join(film, dir, 'events.json')).catch(() => ({}));
      const list = frames.frames ?? [];
      takes[name] = { dir, duration: frames.duration ?? list.at(-1)?.t ?? 0, marks: events.marks ?? {} };
    } catch {
      errors.push(`take "${name}" points at ${dir}, which has no frames.json in the film folder`);
    }
  }

  const holds = tl.holds ?? [];
  if (!Array.isArray(holds)) errors.push("holds must be a list of [from, to, 'reason'] in beats");
  else holds.forEach((h, i) => {
    if (!Array.isArray(h) || !num(h[0]) || !num(h[1]) || h[0] >= h[1] || typeof h[2] !== 'string' || !h[2].trim()) {
      errors.push(`hold ${i + 1} must be [from, to, 'reason'] with from before to and a reason`);
    }
  });

  const shots = tl.shots;
  if (!Array.isArray(shots) || !shots.length) return { errors: [...errors, 'the timeline has no shots'], warnings };

  const said = shots.filter((s) => s?.say).length;
  if (said > MAX_SAY) return { errors: [...errors, `the timeline has ${said} say lines, and a film takes at most ${MAX_SAY}: cut some lines`], warnings };

  let lengths = null;
  if (said) {
    lengths = await readJson(join(film, '.voice', 'lengths.json')).catch(() => null);
    if (!lengths) errors.push('some shots have a say line but .voice/lengths.json is missing: run voice.mjs first');
  }

  let payoffs = 0;
  for (let i = 0; i < shots.length; i++) {
    const s = shots[i], end = shots[i + 1]?.at ?? total;
    const name = `shot ${i + 1} (${s?.type ?? 'no type'} at beat ${s?.at})`;
    const err = (m) => errors.push(`${name}: ${m}`);
    if (!s || !SHOT_TYPES.includes(s.type)) { err(`type must be one of ${SHOT_TYPES.join(', ')}`); continue; }
    for (const k of Object.keys(s)) if (!FIELDS[s.type].includes(k)) err(`unknown field "${k}" (a ${s.type} shot takes ${FIELDS[s.type].join(', ')})`);

    if (!num(s.at) || !Number.isInteger(s.at)) err('"at" must be a whole beat');
    if (i === 0 && s.at !== 0) err('the first shot must start at beat 0');
    if (i > 0 && num(shots[i - 1]?.at) && !(s.at > shots[i - 1].at)) err(`starts at or before the shot before it (beat ${shots[i - 1].at}); "at" must increase`);
    if (s.at >= total) err(`starts at or after the end of the music (beat ${total})`);
    if (s.type === 'hook' && i !== 0) err('a hook can only be the first shot');
    if (s.type === 'hook' && end - s.at > 8) err(`a hook is at most 2 bars (8 beats); this one runs ${end - s.at}`);
    if (s.type === 'end' && i !== shots.length - 1) err('an end shot must be the last shot');
    if (s.type === 'chapter' && end - s.at < 4) err(`a chapter holds at least 1 bar (4 beats); this one runs ${end - s.at}`);
    if (s.payoff) {
      payoffs++;
      if (s.type !== 'footage' && s.type !== 'chain') err('the payoff must be a footage or chain shot');
      if (s.at !== grid.drop_bar * 4) err(`the payoff must start on the drop, beat ${grid.drop_bar * 4} (bar ${grid.drop_bar})`);
    }

    checkLines(s, end, err);

    if (s.type === 'footage' || s.type === 'chain') {
      const take = takes[s.take];
      if (!tl.takes?.[s.take]) { err(`take "${s.take}" is not in takes (${Object.keys(tl.takes ?? {}).join(', ')})`); continue; }
      if (!take) continue;
      if (!checkPlay(s, end, take, err)) continue;
      const keysName = s.type === 'chain' ? 'path' : 'camera';
      checkKeys(s, keysName, end, take, err, (m) => warnings.push(`${name}: ${m}`), sourceRange(s.play, end, sec));
    }
    if (s.type === 'hook' && s.still) {
      const take = takes[s.still.take];
      if (!take) err(`still: take "${s.still.take}" is not in takes`);
      else {
        if (!num(s.still.src) || s.still.src < 0 || s.still.src > take.duration + 1) err(`still: src must be a second inside the take (0 to ${take.duration.toFixed(2)} s)`);
        checkTarget(s.still, 'still', take, err);
      }
    }
    if (s.type === 'end') {
      for (const [j, l] of (s.logos ?? []).entries()) {
        if (typeof l.src !== 'string' || !(await exists(join(film, l.src)))) err(`logo ${j + 1}: ${l.src} is not in the film folder`);
        if (typeof l.label !== 'string') err(`logo ${j + 1} needs a label`);
        if (!num(l.at) || l.at < s.at || l.at >= end) err(`logo ${j + 1} must rise inside the shot (beats ${s.at} to ${end})`);
      }
    }
    if (s.say !== undefined) {
      if (typeof s.say !== 'string') err('say must be the text to speak');
      else if (lengths) {
        const len = lengths[s.say];
        if (!num(len)) err(`no voice clip for "${s.say}": run voice.mjs`);
        else if (len > sec(end - s.at)) err(`the voice clip is ${len.toFixed(2)} s but the shot is ${sec(end - s.at).toFixed(2)} s: shorten the line or lengthen the shot`);
      }
    }
  }
  if (payoffs !== 1) errors.push(`exactly one shot needs payoff: true (found ${payoffs})`);
  return { errors, warnings };
}

function checkLines(s, end, err) {
  const raw = s.type === 'hook' ? (s.lines ?? (s.line ? [s.line] : [])) : s.line ? [s.line] : [];
  if (s.lines !== undefined && !Array.isArray(s.lines)) return err('lines must be a list of lines');
  for (const [j, l] of raw.entries()) {
    const what = raw.length > 1 ? `line ${j + 1}` : 'line';
    if (!l || typeof l.text !== 'string' || !l.text.trim()) return err(`${what} needs text`);
    for (const k of Object.keys(l)) if (!LINE_FIELDS.includes(k)) err(`${what} has an unknown field "${k}" (a line takes ${LINE_FIELDS.join(', ')})`);
    if (l.beats && l.step !== undefined) err(`${what} has both beats and step: give one`);
    try {
      const p = parseLine(l.text);
      if (p.accents > 1) err(`${what} "${l.text}" has ${p.accents} accents; a line has one`);
      if (l.beats && l.beats.length !== p.words.length) err(`${what} "${l.text}" has ${p.words.length} words but ${l.beats.length} beats`);
    } catch (e) { return err(e.message); }
  }
  let lines;
  try { lines = shotLines(s, end); } catch (e) { return err(e.message); }
  for (const [j, l] of lines.entries()) {
    const what = `"${l.text}"`;
    if (l.beats.length !== l.words.length) continue;
    if (l.beats.some((b, k) => !num(b) || (k > 0 && b < l.beats[k - 1]))) { err(`${what}: word beats must be numbers that never go back`); continue; }
    if (l.beats[0] < s.at) err(`${what}: the first word (beat ${l.beats[0]}) comes before the shot starts`);
    const until = l.out ?? end;
    if (l.beats.at(-1) >= until) err(`${what}: the last word (beat ${l.beats.at(-1)}) rises at or after the line leaves (beat ${until})`);
    if (l.out != null && l.out > end) err(`${what}: out (beat ${l.out}) is after the shot ends (beat ${end})`);
    if (s.type === 'hook' && j === 0 && l.beats[0] !== s.at) err(`the hook's first word must rise on beat ${s.at}`);
    if (l.scale !== undefined && !(num(l.scale) && l.scale > 0)) err(`${what}: scale must be a number above 0`);
  }
}

function checkPlay(s, end, take, err) {
  if (!Array.isArray(s.play) || !s.play.length || s.play.some((p) => !Array.isArray(p) || !num(p[0]) || !num(p[1]))) {
    err("play must be a list of [beat, src] or [beat, src, 'hold']");
    return false;
  }
  s.play.forEach(([beat, src, hold], j) => {
    if (j === 0 && beat !== s.at) err(`play must start at the shot's beat ${s.at}, not ${beat}`);
    if (j > 0 && beat <= s.play[j - 1][0]) err(`play entry ${j + 1} (beat ${beat}) must come after the one before it`);
    if (beat < s.at || beat >= end) err(`play entry ${j + 1} (beat ${beat}) is outside the shot (beats ${s.at} to ${end})`);
    if (j > 0 && !halfBeat(beat)) err(`play entry ${j + 1} cuts on beat ${beat}; cuts inside a shot sit on whole or half beats`);
    if (src < 0 || src > take.duration + 1) err(`play entry ${j + 1}: src ${src} s is outside the take (0 to ${take.duration.toFixed(2)} s)`);
    if (hold !== undefined && hold !== 'hold') err(`play entry ${j + 1}: the third entry can only be 'hold'`);
  });
  return true;
}

function checkTarget(k, what, take, err) {
  if ((k.rect === undefined) === (k.on === undefined)) return err(`${what} needs either rect or on, not both or neither`);
  if (k.rect !== undefined && !(Array.isArray(k.rect) && k.rect.length === 4 && k.rect.every(num) && k.rect[2] > 0 && k.rect[3] > 0)) {
    return err(`${what}: rect must be [x, y, w, h] with w and h above 0`);
  }
  if (k.on !== undefined && !take.marks[k.on]) {
    const known = Object.keys(take.marks);
    return err(`${what}: no mark named "${k.on}" in ${take.dir}/events.json (${known.length ? `marks there: ${known.join(', ')}` : 'it has no marks'})`);
  }
  if (k.pad !== undefined && !(Array.isArray(k.pad) && k.pad.length === 2 && k.pad.every(num))) err(`${what}: pad must be [w, h]`);
  if (k.max !== undefined && !(num(k.max) && k.max > 0)) err(`${what}: max must be a number above 0`);
  return true;
}

function checkKeys(s, keysName, end, take, err, warn, [lo, hi]) {
  const keys = s[keysName];
  if (!Array.isArray(keys) || !keys.length) return err(`${keysName} needs at least one key`);
  keys.forEach((k, j) => {
    const what = `${keysName} key ${j + 1}`;
    if (!k || !num(k.at)) return err(`${what} needs an "at" beat`);
    for (const f of Object.keys(k)) if (!KEY_FIELDS[keysName].includes(f)) err(`${what} has an unknown field "${f}" (${keysName} keys take ${KEY_FIELDS[keysName].join(', ')})`);
    if (j === 0 && k.at !== s.at) err(`${what} must be at the shot's beat ${s.at}`);
    if (j > 0 && k.at < keys[j - 1].at) err(`${what} (beat ${k.at}) comes before the key before it`);
    if (k.at < s.at || k.at >= end) err(`${what} (beat ${k.at}) is outside the shot (beats ${s.at} to ${end})`);
    if (keysName === 'path' && k.dur !== undefined && !(num(k.dur) && k.dur > 0)) err(`${what}: dur is the time this chain key takes to settle and must be above 0; for a cut, use a footage shot`);
    if (keysName === 'camera' && k.dur !== undefined && !(num(k.dur) && k.dur >= 0)) err(`${what}: dur must be beats, 0 or more`);
    if (k.ease !== undefined && k.ease !== 'spring') err(`${what}: ease can only be 'spring'`);
    if (keysName === 'camera' && j > 0 && !k.dur && !halfBeat(k.at)) err(`${what} cuts on beat ${k.at}; cuts inside a shot sit on whole or half beats`);
    if (checkTarget(k, what, take, err) === true && k.on !== undefined) {
      const t = take.marks[k.on].t;
      if (num(t) && (t < lo - 2 || t > hi + 2)) {
        warn(`mark "${k.on}" was taken at ${t.toFixed(2)} s, but the shot plays ${lo.toFixed(2)} to ${hi.toFixed(2)} s of the take: its box may not match what is on screen`);
      }
    }
  });
}

async function main() {
  const args = process.argv.slice(2);
  const film = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--timeline');
  if (!film) { console.error('usage: node validate.mjs <film folder> [--timeline <path>]'); process.exit(1); }
  const i = args.indexOf('--timeline');
  const timeline = i >= 0 ? args[i + 1] : join(film, 'timeline.mjs');
  const { errors, warnings } = await validate(film, timeline);
  for (const w of warnings) console.log(`warning: ${w}`);
  for (const e of errors) console.log(`error: ${e}`);
  if (errors.length) process.exit(1);
  console.log('OK');
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
