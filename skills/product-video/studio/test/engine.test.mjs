import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  spring, parseLine, wordBeats, shotLines, resolveShots, cardPlan, declaredCuts, phoneMoments, endHold, markRect, keyRect, frameRect, cameraAt, track, sourceAt, sourceRange, snapped, arrive,
} from '../engine.mjs';
import { readFileSync } from 'node:fs';
import fixture from './fixture/timeline.mjs';

const round = (x, d = 4) => Math.round(x * 10 ** d) / 10 ** d;
const cam = (c) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, round(v)]));
const peak = (zeta) => Math.max(...Array.from({ length: 1200 }, (_, i) => spring(i / 400, 1, zeta)));

test('spring: 0 before its start, within 1.5% of 1 from its settle time on', () => {
  assert.deepEqual([-1, 0, 0.25, 0.5, 1, 2].map((s) => round(spring(s, 1), 4)), [0, 0, 0.5647, 0.9773, 1.0128, 1]);
});

test('spring: damping 0.72 overshoots about 4%, 0.9 by under 0.2%', () => {
  assert.deepEqual([round(peak(0.72), 3), round(peak(0.9), 3)], [1.038, 1.002]);
});

test('spring: a settle of 0 or less is already there, never NaN', () => {
  assert.deepEqual([spring(0.1, 0, 0.9), spring(0.1, -1), spring(0, 0), spring(-0.1, 0)], [1, 1, 0, 0]);
});

test('parseLine: one accent token, forced breaks', () => {
  assert.deepEqual(parseLine('Straight into *Team Inbox.*'), { words: ['Straight', 'into', 'Team Inbox.'], accent: 2, accents: 1, breaks: [] });
  assert.deepEqual(parseLine('In beta now.|Open to every team *soon.*'), {
    words: ['In', 'beta', 'now.', 'Open', 'to', 'every', 'team', 'soon.'], accent: 7, accents: 1, breaks: [2],
  });
  assert.deepEqual(parseLine('No accent here'), { words: ['No', 'accent', 'here'], accent: -1, accents: 0, breaks: [] });
});

test('parseLine: plain errors for broken accents', () => {
  assert.throws(() => parseLine('Turn *on or off.'), { message: '"Turn *on or off." opens an accent with * but never closes it' });
  assert.throws(() => parseLine('pro*duct'), { message: '"pro*duct" has a * in the middle of "pro*duct": an accent starts with * before its first word' });
});

test('wordBeats: explicit beats, or one per step from at', () => {
  assert.deepEqual(wordBeats({ text: 'Now you can *reach* them.', at: 4, step: 0.75 }, 0), [4, 4.75, 5.5, 6.25, 7]);
  assert.deepEqual(wordBeats({ text: 'Ask your *inbox.*' }, 61), [61, 62, 63]);
  assert.deepEqual(wordBeats({ text: 'Ask your *inbox.*', beats: [61, 61.5, 63] }, 0), [61, 61.5, 63]);
});

const line = (text, place, beats, out, extra = {}) => ({ ...parseLine(text), text, place, scale: 1, beats, out, ...extra });

test('shotLines: defaults per shot type', () => {
  assert.deepEqual(shotLines({ type: 'footage', at: 8, line: { text: 'Turn it *on.*' } }, 22), [line('Turn it *on.*', 'headline', [9, 10, 11], 22)]);
  assert.deepEqual(shotLines({ type: 'chapter', at: 56, line: { text: 'Then you *use* it.' } }, 60), [line('Then you *use* it.', 'chapter', [57, 58, 59, 60], 60)]);
  assert.deepEqual(shotLines({ type: 'end', at: 140, line: { text: 'Out *now.*', scale: 5 / 6 } }, 156), [line('Out *now.*', 'end', [140, 141], null, { scale: 5 / 6 })]);
  assert.deepEqual(shotLines(fixture.shots[0], 4), [
    line('Your tools live *everywhere.*', 'hook', [0, 0.5, 1, 1.5], 2),
    line('Now they *meet.*', 'hook', [2, 2.5, 3], 4),
  ]);
});

test('shotLines: a hook with a still sets its lines in the headline column, beside the card', () => {
  const hook = { type: 'hook', at: 0, still: { take: 'app', src: 1, rect: [0, 0, 1600, 1000] }, lines: [{ text: 'Now they *meet.*' }] };
  assert.deepEqual(shotLines(hook, 4), [line('Now they *meet.*', 'headline', [0, 1, 2], 4)]);
});

test('shotLines: a hook line with no start and no end before it is an error', () => {
  assert.throws(() => shotLines({ type: 'hook', at: 0, lines: [{ text: 'One' }, { text: 'Two' }, { text: 'Three' }] }, 8),
    { message: 'hook line 1 needs an "out", or line 2 needs an "at" or "beats"' });
});

test('cardPlan: rises after the hook and the chapter, falls at the chapter and the end', () => {
  const shots = resolveShots(fixture, { bars: 6 });
  assert.deepEqual(shots.map((s) => [s.type, s.at, s.end]), [['hook', 0, 4], ['footage', 4, 8], ['chain', 8, 12], ['chapter', 12, 16], ['footage', 16, 20], ['end', 20, 24]]);
  assert.deepEqual(cardPlan(shots), [
    null,
    { show: 1, rise: 4, fall: null },
    { show: 2, rise: 4, fall: null },
    { show: 2, rise: 4, fall: 12 },
    { show: 4, rise: 16, fall: null },
    { show: 4, rise: 16, fall: 20 },
  ]);
});

test('cardPlan: a hook with a still keeps the card up with no rise', () => {
  assert.deepEqual(cardPlan([{ type: 'hook', at: 0, still: {} }, { type: 'footage', at: 8 }, { type: 'end', at: 12 }]), [
    { show: 0, rise: null, fall: null }, { show: 1, rise: null, fall: null }, { show: 1, rise: null, fall: 12 },
  ]);
});

test("endHold: from the last of the end card's line and logos to start rising, to the film's end", () => {
  const grid = { bars: 6 };
  assert.deepEqual(endHold(resolveShots(fixture, grid), grid), [21, 24]);
  const logosLast = { ...fixture, shots: [...fixture.shots.slice(0, -1), { ...fixture.shots.at(-1), logos: [{ src: 'kit/logos/chat.svg', label: 'Chat', at: 22.5 }] }] };
  assert.deepEqual(endHold(resolveShots(logosLast, grid), grid), [22.5, 24]);
  assert.equal(endHold(resolveShots({ shots: fixture.shots.slice(0, -1) }, grid), grid), null);
});

test('markRect: a small mark grows to 300x80 around its centre; a big one keeps its box', () => {
  assert.deepEqual(markRect({ x: 1278, y: 443, w: 28, h: 16 }), [1142, 411, 300, 80]);
  assert.deepEqual(markRect({ x: 808, y: 420, w: 521, h: 62 }), [808, 411, 521, 80]);
  assert.deepEqual(markRect({ x: 250, y: 90, w: 1100, h: 820 }), [250, 90, 1100, 820]);
  assert.deepEqual(markRect({ x: 100, y: 100, w: 20, h: 20 }, [100, 100]), [60, 60, 100, 100]);
});

test('keyRect: rect wins; on looks up the mark with its pad', () => {
  const marks = { s: { t: 1, x: 1278, y: 443, w: 28, h: 16 } };
  assert.deepEqual(keyRect({ rect: [1, 2, 3, 4] }, marks, [300, 80]), [1, 2, 3, 4]);
  assert.deepEqual(keyRect({ on: 's', pad: [200, 200] }, marks, [300, 80]), [1192, 351, 200, 200]);
  assert.throws(() => keyRect({ on: 'missing' }, marks, [300, 80]), { message: 'no mark named "missing"' });
});

const SLOT = { x: 800, y: 80, w: 1040, h: 920 };

test('frameRect: the card follows the rect inside the slot, zoom capped at max', () => {
  assert.deepEqual(cam(frameRect([0, 0, 1600, 1000], 2.6, SLOT)), { cx: 800, cy: 500, s: 0.65, w: 1040, h: 650 });
  assert.deepEqual(cam(frameRect([490, 662, 330, 80], 3.2, SLOT)), { cx: 655, cy: 702, s: 3.1515, w: 1040, h: 252.1212 });
  assert.deepEqual(cam(frameRect([1296, 734, 288, 112], 2.85, SLOT)), { cx: 1440, cy: 790, s: 2.85, w: 820.8, h: 319.2 });
});

test('cameraAt: a cut, a cubic ease-in-out and a spring', () => {
  const a = frameRect([0, 0, 1600, 1000], 2.6, SLOT), b = frameRect([490, 662, 330, 80], 3.2, SLOT);
  const keys = [{ t: 0, cam: a }, { t: 1, dur: 2, cam: b }];
  assert.deepEqual([0.5, 1, 2, 3].map((t) => round(cameraAt(keys, t).cx, 2)), [800, 800, 727.5, 655]);
  assert.deepEqual(cam(cameraAt([{ t: 0, cam: a }, { t: 1, dur: 0, cam: b }], 1)), cam(b));
  const sprung = [0.5, 1, 1.5, 4].map((t) => round(cameraAt([{ t: 0, cam: a }, { t: 0, dur: 1, ease: 'spring', cam: b }], t).s, 3));
  assert.deepEqual(sprung, [3.041, 3.216, 3.145, 3.152]);
});

test('track: springs add on all five quantities and never stop between targets', () => {
  const c = (cx, cy, s, w, h) => ({ cx, cy, s, w, h });
  const keys = [
    { t: 0, settle: 1, cam: c(0, 0, 1, 100, 100) },
    { t: 1, settle: 1, cam: c(100, 50, Math.E, 200, 50) },
    { t: 1.5, settle: 1, cam: c(200, 100, Math.E ** 2, 300, 0) },
  ];
  assert.deepEqual(cam(track(keys, 0.5)), cam(c(0, 0, 1, 100, 100)));
  assert.deepEqual(cam(track(keys, 1.25)), { cx: 38.5624, cy: 19.2812, s: 1.4705, w: 138.5624, h: 80.7188 });
  assert.deepEqual(cam(track(keys, 1.75)), { cx: 132.3579, cy: 66.1789, s: 3.7568, w: 232.3579, h: 33.8211 });
  assert.deepEqual(cam(track(keys, 10)), cam(c(200, 100, Math.E ** 2, 300, 0)));
  const speeds = Array.from({ length: 30 }, (_, i) => track(keys, 1.01 + i * 0.05).cx - track(keys, 1 + i * 0.05).cx);
  assert.ok(speeds.slice(0, 20).every((v) => v > 0), 'the camera keeps moving from the first target to the last');
});

test('sourceAt and sourceRange: play entries and holds', () => {
  const sec = (b) => b * 0.5;
  const play = [[60, 2.6], [66, 7.2], [75.5, 35.65, 'hold']];
  assert.deepEqual([60, 63, 66, 70, 75.5, 79].map((b) => round(sourceAt(play, sec(b), sec), 3)), [2.6, 4.1, 7.2, 9.2, 35.65, 35.65]);
  assert.deepEqual(sourceRange(play, 80, sec), [2.6, 35.65]);
});

// The engine contract: a change to any look value has to change this test too.
test('look.json holds the contract values', () => {
  assert.deepEqual(JSON.parse(readFileSync(new URL('../look.json', import.meta.url))), {
    "colours": {
      "canvas": "#F7F4EF",
      "ink": "#191714",
      "accent": "#2563EB",
      "secondary": "#6B655D",
      "card": "#FFFFFF"
    },
    "fonts": [
      {
        "family": "Inter",
        "file": "fonts/Inter.ttf",
        "weight": "100 900",
        "style": "normal"
      },
      {
        "family": "Instrument Serif",
        "file": "fonts/InstrumentSerif-Italic.ttf",
        "weight": "400",
        "style": "italic"
      }
    ],
    "type": {
      "family": "Inter",
      "weight": 600,
      "tracking": "-0.025em",
      "lineHeight": 1.06,
      "accent": {
        "family": "Instrument Serif",
        "style": "italic",
        "weight": 400,
        "size": "1.22em",
        "tracking": "-0.005em"
      }
    },
    "words": {
      "mask": "inset(-0.4em -0.3em -0.16em -0.3em)",
      "rise": 135,
      "damping": 0.72,
      "settle": 0.55,
      "exit": 0.32,
      "showBefore": 0.2,
      "hideAfter": 0.4
    },
    "voice": {
      "label": "Narrated by an AI voice",
      "size": 22,
      "weight": 500,
      "tracking": "-0.005em"
    },
    "logos": {
      "rise": 1.6,
      "mask": "inset(-20px -40px 0 -40px)",
      "label": {
        "size": 30,
        "weight": 500,
        "tracking": "-0.01em",
        "gap": 22
      }
    },
    "card": {
      "radius": 20,
      "shadow": "0 30px 70px rgba(40, 28, 16, .12), 0 3px 10px rgba(40, 28, 16, .06)",
      "riseFrom": 1100,
      "riseSettle": 0.75,
      "fallBy": 1150,
      "fallBeats": 1.5,
      "hideBeats": 2
    },
    "camera": {
      "max": 2.6,
      "springDamping": 0.72,
      "chainDamping": 0.9,
      "chainSettleBeats": 1.5,
      "pad": [
        300,
        80
      ]
    },
    "formats": {
      "16:9": {
        "width": 1920,
        "height": 1080,
        "slot": [
          800,
          80,
          1040,
          920
        ],
        "headline": {
          "size": 74,
          "x": [
            120,
            760
          ],
          "y": [
            140,
            940
          ],
          "centre": 540,
          "align": "left"
        },
        "hook": {
          "size": 104,
          "x": [
            0,
            1920
          ],
          "y": [
            470,
            780
          ],
          "top": 470,
          "align": "center"
        },
        "chapter": {
          "size": 104,
          "x": [
            0,
            1920
          ],
          "y": [
            470,
            780
          ],
          "top": 470,
          "align": "center"
        },
        "end": {
          "size": 72,
          "x": [
            120,
            1800
          ],
          "y": [
            520,
            960
          ],
          "top": 590,
          "align": "center"
        },
        "logos": {
          "top": 300,
          "icon": 92,
          "gap": 120
        },
        "voiceLabel": {
          "top": 1018
        }
      },
      "1:1": {
        "width": 1080,
        "height": 1080,
        "slot": [
          60,
          330,
          960,
          690
        ],
        "headline": {
          "size": 58,
          "x": [
            60,
            1020
          ],
          "y": [
            60,
            300
          ],
          "bottom": 300,
          "align": "left"
        },
        "hook": {
          "size": 80,
          "x": [
            60,
            1020
          ],
          "y": [
            240,
            840
          ],
          "centre": 540,
          "align": "center"
        },
        "chapter": {
          "size": 80,
          "x": [
            60,
            1020
          ],
          "y": [
            240,
            840
          ],
          "centre": 540,
          "align": "center"
        },
        "end": {
          "size": 56,
          "x": [
            60,
            1020
          ],
          "y": [
            560,
            1020
          ],
          "top": 640,
          "align": "center"
        },
        "logos": {
          "top": 300,
          "icon": 76,
          "gap": 80
        },
        "voiceLabel": {
          "top": 1032
        }
      }
    }
  });
});

test('declaredCuts: shot starts, play entries and dur-0 keys, but not holds or card moves', () => {
  const plan = (shots) => declaredCuts(shots, cardPlan(shots));
  assert.deepEqual(plan(resolveShots(fixture, { bars: 6 })), [6, 8]);
  const footage = (at, play = [], camera = []) => ({ type: 'footage', at, play: [[at, 0], ...play], camera: [{ at, rect: [0, 0, 1, 1] }, ...camera] });
  assert.deepEqual(plan([
    { type: 'hook', at: 0 },
    footage(8, [[10, 3], [12, 4, 'hold']], [{ at: 9, dur: 2 }, { at: 13.5 }, { at: 14, dur: 0 }]),
    footage(16),
    { type: 'chapter', at: 20 },
    { type: 'chapter', at: 24 },
    { type: 'end', at: 28 },
  ]), [10, 13.5, 14, 16, 24, 28]);
});

const WORDS = { settle: 0.55, damping: 0.72 };

test('phoneMoments: each line once its last word has settled, or just before it leaves', () => {
  // beat 0.5 s: a 0.55 s settle is 1.1 beats. The hook's first line leaves at beat 2, so it is
  // sampled at 1.9, 0.2 s after its last word: 81% risen, which still reads.
  assert.deepEqual(phoneMoments(resolveShots(fixture, { bars: 6 }), WORDS, 0.5), {
    moments: [1.9, 3.9, 7.1, 11.1, 15.1, 19.1, 23.1],
    short: [],
  });
});

test('phoneMoments: a line whose last word is under three quarters risen is listed; every shot is sampled, with no cap', () => {
  const shots = Array.from({ length: 20 }, (_, i) => ({ type: 'footage', at: i * 4, end: i * 4 + 4, lines: [] }));
  shots.push({ type: 'end', at: 80, end: 88, lines: [{ text: 'Out *now.*', beats: [81, 81.5], out: null }] });
  shots.push({ type: 'footage', at: 88, end: 92, lines: [{ text: 'Too *late.*', beats: [89, 91.75], out: 92 }] });
  assert.deepEqual(phoneMoments(shots, WORDS, 0.5), {
    moments: [...Array.from({ length: 20 }, (_, i) => i * 4 + 3), 82.6, 91.9],
    short: ['Too *late.*'],
  });
});

test('arrive and snapped: under half a screen pixel from the target, the camera is there', () => {
  const target = { cx: 800, cy: 500, s: 2, w: 1000, h: 600 };
  assert.equal(arrive({ ...target, cx: 800.2 }, target), target);            // 0.4 px on screen
  assert.deepEqual(arrive({ ...target, cx: 800.3 }, target), { ...target, cx: 800.3 }); // 0.6 px
  assert.equal(arrive({ ...target, s: 2.0009 }, target), target);            // edges move 0.45 px
  assert.deepEqual(arrive({ ...target, s: 2.0011 }, target), { ...target, s: 2.0011 });
  assert.deepEqual(arrive({ ...target, w: 1000.6 }, target), { ...target, w: 1000.6 });
  assert.deepEqual([snapped(0.49), snapped(-0.49), snapped(0.5), snapped(1100)], [0, 0, 0.5, 1100]);
});

test('a settling spring reaches its target exactly instead of creeping', () => {
  const a = frameRect([0, 0, 1600, 1000], 2.6, SLOT), b = frameRect([1296, 734, 288, 112], 2.85, SLOT);
  const keys = [{ t: 0, cam: a }, { t: 0, dur: 1.45, ease: 'spring', cam: b }];
  const late = [2.9, 2.933, 2.967, 3].map((t) => cameraAt(keys, t));
  assert.ok(late.every((c) => c === b), 'every late frame is the target itself');
  const chain = [{ t: 0, settle: 0.7, cam: a }, { t: 0.5, settle: 0.7, cam: b }];
  assert.equal(track(chain, 3), b);
});
