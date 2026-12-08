// Timeline maths shared by engine.html (in the browser) and validate.mjs (in Node).
// Timeline times are beats; functions that take `t` take seconds.

export const SHOT_TYPES = ['hook', 'footage', 'chain', 'chapter', 'end'];
export const FORMATS = ['16:9', '1:1'];

export const clamp01 = (x) => Math.max(0, Math.min(1, x));
export const easeInOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);
export const easeIn = (p) => p * p * p;

// Closed-form damped spring from 0 to 1; its swing has shrunk to 1% by `settle` seconds.
// Damping 0.72 overshoots about 4%; 0.9 shows none.
export function spring(s, settle = 0.55, zeta = 0.72) {
  if (s <= 0) return 0;
  if (settle <= 0) return 1;
  const w = 4.6 / (zeta * settle), wd = w * Math.sqrt(1 - zeta * zeta);
  return 1 - Math.exp(-zeta * w * s) * (Math.cos(wd * s) + (zeta * w / wd) * Math.sin(wd * s));
}

// "Now *Team Inbox.*|is on" -> words ['Now', 'Team Inbox.', 'is', 'on'], accent 1, breaks [1].
// Words inside one *…* pair rise as one token; | forces a line break after the word before it.
export function parseLine(text) {
  const words = [], breaks = [];
  let accent = -1, accents = 0, group = null;
  for (const piece of String(text).replace(/\|/g, ' | ').split(/\s+/).filter(Boolean)) {
    if (piece === '|') {
      if (group) throw new Error(`"${text}" has a | inside its *…* accent`);
      if (words.length) breaks.push(words.length - 1);
    } else if (group) {
      group.push(piece);
      if (piece.includes('*')) { words.push(group.join(' ').replaceAll('*', '')); accent = words.length - 1; accents++; group = null; }
    } else if (piece.startsWith('*')) {
      if (piece.slice(1).includes('*')) { words.push(piece.replaceAll('*', '')); accent = words.length - 1; accents++; } else group = [piece];
    } else if (piece.includes('*')) {
      throw new Error(`"${text}" has a * in the middle of "${piece}": an accent starts with * before its first word`);
    } else words.push(piece);
  }
  if (group) throw new Error(`"${text}" opens an accent with * but never closes it`);
  return { words, accent, accents, breaks };
}

// The beat each word of a line rises on.
export function wordBeats(line, defaultAt) {
  if (line.beats) return line.beats;
  const { words } = parseLine(line.text);
  const at = line.at ?? defaultAt, step = line.step ?? 1;
  return words.map((_, i) => at + i * step);
}

const PLACE = { hook: 'hook', chapter: 'chapter', footage: 'headline', chain: 'headline', end: 'end' };

// Lines of one shot with their word beats and exit beat (null: never exits). A hook with a still
// has the card up beside its lines, so they sit in the headline column, as on footage.
export function shotLines(shot, end) {
  const place = shot.type === 'hook' && shot.still ? 'headline' : PLACE[shot.type];
  const one = (line, at, out) => ({ ...parseLine(line.text), text: line.text, place, scale: line.scale ?? 1, beats: wordBeats(line, at), out });
  if (shot.type === 'hook') {
    const lines = shot.lines ?? (shot.line ? [shot.line] : []);
    const starts = lines.map((l) => l.beats?.[0] ?? l.at ?? null);
    const out = [];
    return lines.map((l, i) => {
      const at = starts[i] ?? (i === 0 ? shot.at : out[i - 1]);
      out[i] = l.out ?? (i + 1 < lines.length ? starts[i + 1] : end);
      if (out[i] == null) throw new Error(`hook line ${i + 1} needs an "out", or line ${i + 2} needs an "at" or "beats"`);
      return one(l, at, out[i]);
    });
  }
  if (!shot.line) return [];
  const at = shot.type === 'end' ? shot.at : shot.at + 1;
  return [one(shot.line, at, shot.type === 'end' ? null : shot.line.out ?? end)];
}

// Shots with their end beat and resolved lines. A shot ends where the next starts; the last at grid.bars × 4.
export function resolveShots(timeline, grid) {
  return timeline.shots.map((shot, index, all) => {
    const end = all[index + 1]?.at ?? grid.bars * 4;
    return { ...shot, index, end, lines: shotLines(shot, end) };
  });
}

// Which shot draws the card, and when it rises and falls. The card rises at the first
// footage or chain shot after a hook or chapter, and falls at a chapter or end shot,
// keeping the last footage shot's frame and camera while it falls.
export function cardPlan(shots) {
  let rise;
  return shots.map((s, i) => {
    const up = s.type === 'footage' || s.type === 'chain' || (s.type === 'hook' && !!s.still);
    if (up) {
      if (rise === undefined) rise = s.type === 'hook' ? null : s.at;
      return { show: i, rise, fall: null };
    }
    if (rise !== undefined) {
      const plan = { show: i - 1, rise, fall: s.at };
      rise = undefined;
      return plan;
    }
    return null;
  });
}

// Beats the timeline cuts on: shot starts, play entries and dur-0 camera keys, except
// 'hold' entries and the shot starts where the card rises or falls (those are moves).
export function declaredCuts(shots, plan) {
  const cuts = new Set();
  shots.forEach((s, i) => {
    const rises = plan[i]?.rise === s.at && plan[i].show === i, falls = plan[i]?.fall === s.at;
    if (s.at > 0 && !rises && !falls) cuts.add(s.at);
    for (const p of (s.play ?? []).slice(1)) if (p[2] !== 'hold') cuts.add(p[0]);
    for (const k of (s.camera ?? []).slice(1)) if (!k.dur) cuts.add(k.at);
  });
  return [...cuts].sort((a, b) => a - b);
}

// The end card's hold by design, [from, to] in beats: from the last of its line and logos to
// start rising until the film ends, since its line never exits. null with no end card.
export function endHold(shots, grid) {
  const end = shots.find((s) => s.type === 'end');
  if (!end) return null;
  const starts = [...end.lines.map((l) => l.beats[0]), ...(end.logos ?? []).map((l) => l.at)];
  return [starts.length ? Math.max(...starts) : end.at, grid.bars * 4];
}

// Beats the phone sheet samples: each line once its last word has had the word spring's
// settle time (look.json words.settle, in seconds), or just before the line leaves if that
// comes first; a shot with no line on its last beat. `short` lists lines whose last word is
// still under three quarters risen at its sample: the mask then hides a quarter of it.
export function phoneMoments(shots, words, beat) {
  const moments = [], short = [];
  for (const s of shots) {
    if (!s.lines.length) moments.push(s.end - 1);
    for (const l of s.lines) {
      const last = l.beats.at(-1), leaves = Math.min(l.out ?? s.end, s.end) - 0.1;
      const at = Math.min(last + words.settle / beat, leaves);
      moments.push(Math.round(at * 1000) / 1000);
      if (spring((at - last) * beat, words.settle, words.damping) < 0.75) short.push(l.text);
    }
  }
  return { moments, short };
}

// A mark's box, grown to at least `pad` around its centre so a small control keeps a readable card.
export function markRect(mark, pad = [300, 80]) {
  const w = Math.max(mark.w, pad[0]), h = Math.max(mark.h, pad[1]);
  return [mark.x + mark.w / 2 - w / 2, mark.y + mark.h / 2 - h / 2, w, h];
}

export function keyRect(key, marks, pad) {
  if (key.rect) return key.rect;
  const mark = marks?.[key.on];
  if (!mark) throw new Error(`no mark named "${key.on}"`);
  return markRect(mark, key.pad ?? pad);
}

// The camera that shows `rect` in the slot: centre, scale, and the card size that follows the rect.
export function frameRect(rect, max, slot) {
  const [x, y, w, h] = rect;
  const s = Math.min(slot.w / w, slot.h / h, max);
  return { cx: x + w / 2, cy: y + h / 2, s, w: w * s, h: h * s };
}

// A spring or ease that has nearly arrived keeps moving by fractions of a pixel, by less
// than Chromium re-rasters for, so the picture would depend on the frame before. Below
// half a screen pixel from where it is going, it is there.
const NEAR = 0.5;

export function snapped(px) {
  return Math.abs(px) < NEAR ? 0 : px;
}

// The camera at its target once no part of the card is more than NEAR px from it.
export function arrive(cam, target) {
  const edge = (Math.abs(cam.s - target.s) / target.s) * Math.max(target.w, target.h);
  const off = Math.max(Math.abs(cam.cx - target.cx) * target.s, Math.abs(cam.cy - target.cy) * target.s,
    Math.abs(cam.w - target.w), Math.abs(cam.h - target.h), edge);
  return off < NEAR ? target : cam;
}

function lerpCam(a, b, e) {
  const l = (p, q) => p + (q - p) * e;
  return { cx: l(a.cx, b.cx), cy: l(a.cy, b.cy), s: Math.exp(l(Math.log(a.s), Math.log(b.s))), w: l(a.w, b.w), h: l(a.h, b.h) };
}

// Footage camera: the first key frames the start; each later key is a cut (no dur), a cubic
// ease-in-out, or a spring, blended from wherever the camera is at time t.
// keys: [{ t, dur, ease, cam }] in seconds.
export function cameraAt(keys, t, zeta = 0.72) {
  let cam = keys[0].cam, target = keys[0].cam;
  for (const k of keys.slice(1)) {
    if (k.t > t) break;
    target = k.cam;
    if (!k.dur) { cam = k.cam; continue; }
    const local = t - k.t;
    const e = k.ease === 'spring' ? spring(local, k.dur, zeta) : easeInOut(clamp01(local / k.dur));
    cam = lerpCam(cam, k.cam, e);
  }
  return arrive(cam, target);
}

// Chain camera: each key starts its own spring and the springs add, on all five quantities
// (centre x, centre y, log zoom, card width, card height), so the camera never stops between
// targets. keys: [{ t, settle, cam }] in seconds.
export function track(keys, t, zeta = 0.9) {
  const q = (c) => [c.cx, c.cy, Math.log(c.s), c.w, c.h];
  const v = q(keys[0].cam);
  let target = keys[0].cam;
  for (let i = 1; i < keys.length; i++) {
    if (keys[i].t <= t) target = keys[i].cam;
    const e = spring(t - keys[i].t, keys[i].settle, zeta), a = q(keys[i - 1].cam), b = q(keys[i].cam);
    for (let j = 0; j < 5; j++) v[j] += (b[j] - a[j]) * e;
  }
  return arrive({ cx: v[0], cy: v[1], s: Math.exp(v[2]), w: v[3], h: v[4] }, target);
}

// Seconds into the take at film time t. play: [[beat, src], [beat, src, 'hold'], …].
export function sourceAt(play, t, sec) {
  let seg = play[0];
  for (const p of play) if (sec(p[0]) <= t) seg = p;
  return seg[2] === 'hold' ? seg[1] : seg[1] + (t - sec(seg[0]));
}

// The take's src range a shot plays, in seconds: [first, last].
export function sourceRange(play, end, sec) {
  let lo = Infinity, hi = -Infinity;
  play.forEach((p, i) => {
    const until = i + 1 < play.length ? play[i + 1][0] : end;
    const last = p[2] === 'hold' ? p[1] : p[1] + sec(until) - sec(p[0]);
    lo = Math.min(lo, p[1]); hi = Math.max(hi, last);
  });
  return [lo, hi];
}

// The last frame at or before srcT.
export function frameIndex(list, srcT) {
  let lo = 0, hi = list.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (list[mid].t <= srcT) lo = mid; else hi = mid - 1; }
  return lo;
}
