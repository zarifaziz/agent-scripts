# Studio

Turn the script and the takes into the film: a music bed, a timeline, then the gates in order. The commands are in
SKILL.md's Commands section; this page says how to use them.

## Track and bed

1. **Pick a track** from [reference/TRACKS.md](../reference/TRACKS.md) by mood and use. Rising Forest is the default.
2. **Choose the film's length and its payoff bar** from the script's beats, at the track's tempo
   ([phases/script.md](script.md) gives the default's). A 75-second film at 124 BPM is about 39 bars, and a payoff
   about 60 seconds in sits on bar 32.
3. **Build the bed** with `build_music.py --film <film> --track <id> --bars <length> --drop-bar <payoff bar>`. It repeats or cuts
   whole 8-bar phrases before the track's drop so the drop lands on that bar, and prints what it did ("film bars
   16-24 = track bars 8-16"). It writes `kit/music.wav` and `kit/grid.json`.
   - When the bar cannot be reached it prints the nearest ones: move the payoff there and change the script's beats.
   - When the track runs out before the film ends, shorten the film or pick another track.
4. **Logos (optional).** The end card can show the app's own icons above its line; without them it is the line
   alone. Use them only when you have the SVG files: the app's own icons usually live in its frontend repo's assets,
   so ask the user or an engineer for them. Save each in `kit/logos/`.

## Timeline

Write `timeline.mjs` from `SCRIPT.md` and the takes' `events.json`, following
[reference/TIMELINE.md](../reference/TIMELINE.md). Its `formats` are the film's: `['16:9']` for an internal film,
`['16:9', '1:1']` for public LinkedIn. Times are beats; a take's moments (`src`) are seconds into it, read
from its notes, clicks and marks.

## Gates

Pass them in this order. A gate that fails sends you back to fix the timeline (or re-take a scene), then on through
the gates again from Voice when a `say` line changed, or from Validate otherwise.

| Gate | Passes when |
|---|---|
| Voice (films with a voice) | `voice.mjs` prints a length for every `say` line; a line longer than its shot fails Validate. A turned-down key: the user saves a new one per [phases/setup.md](setup.md) (Voice key) |
| Validate | `validate.mjs` prints `OK`. Read each warning too: a mark taken long before or after the seconds a shot plays may frame the wrong thing |
| Stills | `render.mjs --stills bars --twice` for each of the film's formats writes one still per bar plus the payoff to `out/film-16x9/stills/` (or `film-1x1`), tiles them in `sheet.png`, and prints "each identical on a second seek". A line too long for its space stops it with the line named: shorten it or lower its `scale`. When a still looks wrong, [reference/RULES.md](../reference/RULES.md) says what the engine does and why |
| Critique of the stills | a stills round in `REVIEW.md` scores 8 or more on each criterion it scores ([reference/CRITIQUE.md](../reference/CRITIQUE.md)). Fix here, before the full render: a full render takes minutes, a still seconds |
| Render | `render.mjs` for each of the film's formats writes `out/film-16x9.mp4` (or `film-1x1.mp4`) and prints its frame count, with no page error |
| Checks | `checks.py` for each of the film's formats prints `checks passed`: no single-frame pops, no declared cut off its beat, loudness -14 ±0.5 LUFS, every hold over 2 bars listed in `holds` ([reference/TIMELINE.md](../reference/TIMELINE.md), The file). It writes `contact.png`, `phone.png` and `strips/` to `out/film-16x9/` (or `film-1x1`) |
| Critique | the film in each of its formats meets SKILL.md step 4's bar, scored per [reference/CRITIQUE.md](../reference/CRITIQUE.md) |

Checks also lists hard changes no cut declares and lines that leave before they have risen. Neither fails the gate;
both go into the critique.

To look at a fix, render only the seconds around it with `--from` and `--to`, then render the whole film again once
the round is done.
