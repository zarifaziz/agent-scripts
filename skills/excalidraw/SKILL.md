---
name: excalidraw
description: Draw a flowchart or architecture diagram on the user's Excalidraw board in their own hand-drawn style, as native editable shapes. Use when the user asks for an Excalidraw diagram, wants something added to their Excalidraw board, or wants an existing Excalidraw diagram restyled to match their others. Pasting into the board needs Claude in Chrome and macOS; without them it produces a clipboard file.
---

# Excalidraw

Draw it like a _whiteboard sketch_: something the user could have drawn while talking. A polished, slide-like diagram is the failure this skill exists to prevent.

## The style

- **Boxes** hold a name of one to four words. Explanation goes on the arrows or in a loose note, or gets cut.
- **Arrow labels** are short, lowercase and spoken: "queues the job", "picks it up".
- **Black** is the default. Purple outlines mark one kind of thing (the infrastructure, the agent parts). Orange marks what is new or planned. Fill one or two boxes only, the ones the diagram is about.
- **One node per actor.** Return arrows go back to the same box, with their own label.
- **Everything is loose:** no background card, header strip, legend, category captions or date.

`sketch.py` sets the font, wobble, corners and attached arrows. When the board already has diagrams that look different from this, measure theirs (step 1) and match them instead.

## Steps

### 1. Read the board

Skip to step 2 if there is no board to paste into.

Load the Chrome tools, pick the Chrome profile that holds the board, and open https://excalidraw.com/. The scene lives in that profile's `localStorage`: `excalidraw` holds the elements and `excalidraw-state` holds zoom, scroll and `selectedElementIds`. Read them with the JavaScript tool, only ever read: the app overwrites direct edits. Tool output is cut at about 1,000 characters, so return counts and summaries.

- Save the live elements as the baseline: `window.__before = JSON.parse(localStorage.excalidraw).filter(e => !e.isDeleted)`. A page reload loses it.
- Tally `fontFamily`, `fontSize`, `strokeColor`, `backgroundColor`, `roughness` and `roundness` across the user's own diagrams, and take one screenshot of them up close.
- Find an empty area near related drawings, with 300 units clear on every side. For arrows, compute bounds from `points`; `x + width` is wrong when they run leftwards.

Done when you have the baseline, know whether the style matches, and have an empty area's coordinates.

### 2. Build it

Write a short script in a temporary folder that uses `sketch.py` from this skill's folder:

```python
import sys

sys.path.insert(0, "<this skill's folder>")
from sketch import FILL_PURPLE, ORANGE, PURPLE, Sketch

s = Sketch()
s.title("Coffee orders", 230, 0)
s.box("customer", "Customer", 0, 80, w=200)
s.box("till", "Till", 420, 80, w=200, fill=FILL_PURPLE)
s.box("barista", "Barista", 420, 250, w=200, color=PURPLE)
s.arrow(("customer", "right", 0.15), ("till", "left", 0.15), "orders a flat white")
s.arrow(("till", "left", 0.85), ("customer", "right", 0.85), "takes payment")
s.arrow(("till", "bottom"), ("barista", "top"), "prints the ticket", PURPLE)
s.arrow(("barista", "left"), ("customer", "bottom"), "calls your name", PURPLE, via=(200, 270))
s.area("Later", 700, 80, 210, 120)
s.box("app", "Order ahead", 724, 126, color=ORANGE)
s.save("diagram.json")
```

Spacing that works: 220 units between boxes side by side, 170 between rows joined by labelled arrows. For a there-and-back pair, make the boxes 200 wide and put the arrows at 0.15 and 0.85 on the sides, or 0.1 and 0.9 on top and bottom.

Done when `save` prints no `WARNING`.

### 3. Paste it

Copy with `LC_ALL=en_US.UTF-8 pbcopy < diagram.json`. This replaces the user's clipboard.

With no browser, give the user that file and say: copy its contents, click an empty part of the board, press Cmd+V once. Stop there.

Otherwise, on the board:

1. Press `v` for the Select tool, because the eraser may still be active.
2. Scroll to the empty area and hover over its centre. The paste lands centred on the pointer.
3. Press `cmd+v` once.
4. Press `shift+2` to zoom to the new diagram, then `Escape`, then take a screenshot.

If it looks wrong, delete it as in step 4, fix the script and paste again.

Done when the screenshot reads like the user's own diagrams: labels centred, nothing overlapping, every arrow clear.

### 4. Replace an old version

Only when the new diagram replaces one the user asked you to change.

Paste and check the new one in empty space first. Then, for each copy to remove, select it (click a grouped one, drag a box around a loose one) and read `selectedElementIds`. Press `Delete` only when the count is exactly that diagram's and it contains none of the user's other elements. Then paste the good version where the old one was.

Use `Delete` for this and leave `cmd+z` alone: undo steps through selection changes too, so it can look as if it worked when the paste is still there.

### 5. Prove the rest is untouched

Compare the board with `__before`, ignoring `index`, which Excalidraw renumbers. Every element should be present and identical, except a diagram you were asked to replace. Leave the view on the new diagram.

Tell the user where it is, what wording you cut, and that their other drawings are unchanged. If the comparison finds a difference, report it first.
