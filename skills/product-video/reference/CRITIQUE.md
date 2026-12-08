# Critique

Before showing the user anything, stills or film, be a harsh motion director, not a proud author.

## What to look at

- The stills gate: `out/film-16x9/stills/sheet.png` (and `out/film-1x1/stills/sheet.png` for a LinkedIn film), and
  any single still that looks off.
- The film: `contact.png`, `phone.png` and every image in `strips/` in `out/film-16x9/` (and `out/film-1x1/`).
- What checks lists for the critique: hard changes no cut declares, and lines that leave before they have risen.

Which criteria each round scores is under REVIEW.md below.

## The six criteria

Score each 1 to 10:

1. **Hook**: the first 2 seconds make you want the next 2.
2. **Readability**: every line and key moment in the app reads at phone width. On the film, look at `phone.png`
   (390 px a frame). On the stills, look at `sheet.png` at full size: each still there is 480 px wide, about a
   phone's width.
3. **Motion**: springs settle, nothing slides at a constant speed, zoomed text stays sharp, nothing overshoots its
   target on a pan.
4. **Pace**: as [LOOK.md](LOOK.md) (Motion) sets it; a longer hold has a reason.
5. **Look**: [LOOK.md](LOOK.md) followed, nothing from its Banned list.
6. **Grid**: every cut on a beat, the drop on the payoff.

Then name the 3 biggest problems, each with its time. Hunt for: text popping in, a line over the card, a line cut off,
a target off screen, blurry zoomed text, a held beat with nothing happening, raw markdown, the page behind a dialog,
and anything `SCRIPT.md` keeps out of frame.

## REVIEW.md

Add each round at the end of `REVIEW.md` in the film folder, then fix its problems and score again. A stills round
is headed with the formats it looks at, `(stills, 16:9)` or `(stills, 16:9 and 1:1)`, and scores only Hook, Readability and Look; a film round scores all six.

```
## Round 1 (stills, 16:9 and 1:1)

Hook 8 · Readability 8 · Look 9

1. Bar 11 1:1: the tool chips are too small to read. Fix: frame the chips alone, max 2.9.

## Round 2 (film, 16:9 and 1:1)

Hook 8 · Readability 7 · Motion 8 · Pace 8 · Look 9 · Grid 9

1. 0:21 (beat 43) 1:1: "Turn it on for everyone." wraps to three lines and touches the card. Fix: shorten to
   "Turn it *on.*"
2. 0:36 (beat 75) the tool chips are too small to read on a phone. Fix: frame the chips alone, max 2.9.
3. 0:58 (beat 120) four bars hold on "Allowed once" with nothing moving. Fix: cut at beat 123 to the schedule saving.
```
