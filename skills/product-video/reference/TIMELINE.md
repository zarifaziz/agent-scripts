# timeline.mjs

The film as data: which take plays when, what the camera frames, and when each word rises. Times are beats on the
film's `kit/grid.json`; a take's moments (`src`) are seconds into it; rects are `[x, y, w, h]` in the app's pixels as
the take saw them (1600x1000 for a recorded take). Each timeline is self-contained.

The examples below are line ranges in the studio's fixture film,
[studio/test/fixture/timeline.mjs](../studio/test/fixture/timeline.mjs): a short film with every shot type, which the
tests render. Read the lines named.

## The file

```js
export default {
  takes: { settings: 'rec2/settings', … },   // name → folder of the take, in the film folder
  formats: ['16:9', '1:1'],            // ['16:9'] unless the film is for public LinkedIn
  holds: [[18, 30, 'the switch flips off and back on'], …],
  shots: [ … ],                         // `at` increases; a shot ends where the next starts
};
```

Example: timeline.mjs lines 6-9. `holds` lists, in beats, every stretch over 2 bars where the picture stays still on
purpose, with its reason. Checks passes a detected hold when a listed one covers it to within half a beat at each end.
The end card's own hold is listed already: from the last of its line and logos to start rising, to the film's end.

## Shot fields

- `type`: `hook`, `footage`, `chain`, `chapter` or `end`.
- `take`: on a footage or chain shot, the name in `takes` it plays from.
- `at`: the beat the shot starts, a whole beat. The first shot starts at 0.
- `line`: `{ text, at, step, beats, out, scale }`. `text` marks the one accent with `*stars*` (several words in one
  pair rise as one: `*Team Inbox.*`) and forces a line break with `|`. Words rise one per `step` beats (default 1)
  from `at`, or on the `beats` listed, one per word. `at` defaults to the shot's start, plus 1 on footage, chain and
  chapter shots. The line leaves at `out`, by default the shot's end. `scale` sizes the line against its format's
  default (`5 / 6` on the fixture's end card).
- `play`: `[beat, src]` pairs, a cut to that moment of the take at that beat. A third entry `'hold'` freezes that
  frame.
- `camera` (footage) or `path` (chain): keys of `{ at, rect }` or `{ at, on: '<mark>', pad }`, with optional `max` (the
  zoom cap) and `dur` (beats). `pad` is `[w, h]`, the least size a mark grows to. A camera key with `dur` eases there; without it, it cuts; `ease: 'spring'` springs.
  Every path key springs, and its `dur` is how long it takes to settle.
- `payoff: true` on exactly one footage or chain shot, which starts on the drop (`drop_bar × 4` in `kit/grid.json`).
- `logos` (end): optional icons that rise above the line, each `{ src: 'kit/logos/<name>.svg', label, at }`.
- `say`: the spoken line, for a film with a voice. It plays from the shot's start and must end before the shot does.

Cuts inside a shot (`play` entries after the first, camera keys without `dur`) sit on whole or half beats.

## The five shot types

| Type | What it is | Example |
|---|---|---|
| `hook` | the first shot, at most 2 bars, lines centred on the canvas, first word on beat 0; `lines` lists them in order. A `still: { take, src, rect }` shows one real frame in the card from the first beat, and the lines then sit in the headline column, as on footage | timeline.mjs 10-13 |
| `footage` | a line in the headline column, footage in the card, one camera move at a time | timeline.mjs 14-21 |
| `footage` with `payoff: true` | the drop's shot: a hard cut, then a spring push-in | timeline.mjs 31-37 |
| `chain` | one camera move through several targets: each starts its own spring and the springs add, so the camera never stops between them | timeline.mjs 22-29 |
| `chapter` | a line takes the whole canvas, at least 1 bar (the card's fall and rise: [LOOK.md](LOOK.md)) | timeline.mjs 30 |
| `end` | the app's own icons rise, then the status line, which never leaves | timeline.mjs 38-44 |

A camera target can be a mark from the take's `events.json` (`on: 'tile-mail'`), grown to at least 300x80 around its
centre. A small mark next to the edge of a dialog grows past that edge: frame a larger mark or a `rect` around it
instead.

## Formats

Every film is made in 16:9; a film for public LinkedIn is made in 1:1 as well. One timeline drives both; each lays
the same shots out for its own shape, never cropped.

```
16:9  1920x1080                         1:1  1080x1080
┌──────────────────────────────┐        ┌───────────────────┐
│ headline  │                  │        │ headline band     │
│ column    │   card slot      │        ├───────────────────┤
│ (left)    │   (right)        │        │ card slot         │
└──────────────────────────────┘        └───────────────────┘
```

Each format's spaces are in `studio/look.json` under `formats`. The stills gate shows each format the film is made in.

## What validate checks

Fields and types; `at` increasing, on whole beats; the cut rule above; every take, mark and logo exists;
`src` inside its take; one payoff, on the drop; hook at most 2 bars, chapter at least 1; one accent per line and one
beat per word; every `say` line has a length from `voice.mjs` that fits its shot. It warns when a mark was taken more than 2 seconds
away from the seconds its shot plays. Its messages name the shot and the field.
