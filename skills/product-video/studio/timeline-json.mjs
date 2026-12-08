// Prints a timeline as JSON for checks.py, with what the engine works out from it: each
// shot's end and line beats, the card plan, the declared cuts, the end card's hold and the phone
// sheet's moments.
// One source for both.
//
//   node timeline-json.mjs <timeline.mjs> <grid.json>
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveShots, cardPlan, declaredCuts, phoneMoments, endHold } from './engine.mjs';

const timeline = (await import(pathToFileURL(resolve(process.argv[2])).href)).default;
const grid = JSON.parse(readFileSync(process.argv[3], 'utf8'));
const look = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'look.json'), 'utf8'));
const shots = resolveShots(timeline, grid);
const card = cardPlan(shots);
console.log(JSON.stringify({
  ...timeline,
  resolved: {
    shots: shots.map((s) => ({ type: s.type, at: s.at, end: s.end, lines: s.lines.map((l) => ({ text: l.text, beats: l.beats, out: l.out })) })),
    card,
    cuts: declaredCuts(shots, card),
    endHold: endHold(shots, grid),
    phone: phoneMoments(shots, look.words, grid.beat),
  },
}));
