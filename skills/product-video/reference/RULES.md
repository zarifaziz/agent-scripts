# Engine rules

The rules every film keeps, and the contract the engine (`studio/engine.html`) follows. The engine enforces them;
this page is what to write a timeline against, and what to expect when a still looks wrong.

## Pipeline

```
scenes/*.scene.mjs ── record ──▶ rec/<scene>/ frames, events.json, restore.json ─┐
screen.mov ── import + regions.py ────────────▶ rec/<take>/ ──────────────────────┤
tracks.json ── build_music.py ──▶ kit/music.wav + kit/grid.json ──────────────────┤
SCRIPT.md ──(you)──▶ timeline.mjs ── validate ──▶ OK ─────────────────────────────┤
                                                                                  ▼
                      engine.html: seek(t) draws one frame (headless Chromium)
                                  │
                   render.mjs ────┴──▶ out/film-16x9.mp4, and out/film-1x1.mp4 for a LinkedIn film
                                  │     (H.264, AAC, -14 LUFS)
                                  │
                    checks.py ────┴──▶ contact.png, phone.png, strips/, pops, holds, cuts, loudness
```

## Rules

1. **Every frame is a pure function of t.** The same moment draws the same picture, whatever was drawn before it.
2. **Springs are closed form.** Text and `ease: 'spring'` camera keys overshoot a little (damping 0.72, about 4%);
   chain springs do not (damping 0.9), because a pan that swings past its target reads as a mistake.
3. **The camera is one transform on one container**, one move at a time, zoom in log space. A chain is the one camera
   move that may still be settling when the next target starts.
4. **Jump-cut the waiting.** Keep one short "Generating…" moment, then cut on a beat to the finished answer. Footage
   plays at 1x.
5. **Cut onto the final render.** Mid-stream the chat shows raw markdown; an answer starts after it settles.
6. **The music drop lands on the payoff shot.**
7. **Frame the label, then the control.** When a label sits far from its switch, frame the label, then pan along the
   row to the control.

## Engine contract

Each value is in `studio/look.json`, under the key named; the engine tests pin them.

| Behaviour | `look.json` |
|---|---|
| A camera key eases cubic in-out over `dur` beats; no `dur` (or 0) is a cut; `ease: 'spring'` settles in `dur` beats | `camera.springDamping` |
| A chain's springs add on centre, zoom and card size; each settles in its key's `dur`, or by default | `camera.chainDamping`, `camera.chainSettleBeats` |
| Zoom is capped at `max` per key, or by default | `camera.max` |
| A mark target grows to at least this size around its centre (`pad` per key) | `camera.pad` |
| The card is the framed rect at the camera's scale, inside the format's card slot | `formats.<f>.slot` |
| A line shows just before its first word and hides just after its `out` | `words.showBefore`, `words.hideAfter` |
| Each word rises out of its mask on a spring, and exits upwards | `words.rise`, `words.settle`, `words.damping`, `words.exit`, `words.mask` |
| Logos rise like words, further | `logos.rise`, `logos.mask`, `logos.label` |
| The card's rise and fall ([LOOK.md](LOOK.md), Motion); a falling card keeps its last frame and camera | `card.riseFrom`, `card.riseSettle`, `card.fallBy`, `card.fallBeats`, `card.hideBeats` |
| The end card runs to the end of the music; its line never exits | — |
| Type, accent, card, colours and fonts | `type`, `colours`, `card`, `fonts` (the font files are `studio/fonts/`) |
| Where each line sits in each format, and the room it has | `formats.<f>.headline`, `.hook`, `.chapter`, `.end`, `.logos` |
| A voiced film says so on its hook and end card | `voice`, `formats.<f>.voiceLabel` |

Lines and logos draw above the card. A line that does not fit its space stops the render with the line named.
