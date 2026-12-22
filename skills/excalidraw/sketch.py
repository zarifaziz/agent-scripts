"""Build a hand-drawn Excalidraw flowchart as native, editable elements.

Coordinates are canvas units: x grows right, y grows down.
"""

import json
import random

BLACK, PURPLE, ORANGE = "#1e1e1e", "#6741d9", "#f08c00"
FILL_PURPLE, FILL_GREEN = "#d0bfff", "#b2f2bb"

EXCALIFONT = 5
LINE_HEIGHT = 1.25
ARROW_GAP = 6

# Advance widths of ASCII 32-126 in Excalifont at 100px. Excalidraw trusts the
# pasted text size, so a wrong width puts labels off-centre.
_WIDTHS = [
    40, 31, 37, 78, 72, 93, 72, 22, 44, 40, 53, 55, 26, 41, 27, 56, 66, 43, 70,
    61, 59, 62, 64, 56, 64, 63, 26, 30, 55, 55, 55, 47, 83, 68, 76, 63, 78, 71,
    66, 78, 57, 55, 57, 61, 54, 77, 63, 77, 70, 77, 74, 62, 86, 73, 59, 79, 63,
    56, 83, 47, 59, 50, 51, 67, 60, 58, 56, 50, 61, 54, 50, 56, 57, 24, 33, 53,
    23, 66, 53, 60, 54, 54, 41, 54, 55, 55, 53, 69, 59, 53, 57, 50, 30, 54, 67,
]  # fmt: skip


def text_size(text, size=16):
    lines = text.split("\n")
    widths = [
        sum(_WIDTHS[ord(c) - 32] if 32 <= ord(c) < 127 else 65 for c in line)
        for line in lines
    ]
    return max(widths) * size / 100, len(lines) * size * LINE_HEIGHT


class Sketch:
    def __init__(self):
        self.elements = []
        self.boxes = {}
        self.warnings = []

    def _add(self, kind, x, y, w, h, color, **extra):
        element = {
            "id": f"sketch_{random.getrandbits(48):x}",
            "type": kind,
            "x": x,
            "y": y,
            "width": w,
            "height": h,
            "angle": 0,
            "strokeColor": color,
            "backgroundColor": "transparent",
            "fillStyle": "solid",
            "strokeWidth": 2,
            "strokeStyle": "solid",
            "roughness": 1,
            "opacity": 100,
            "groupIds": [],
            "frameId": None,
            "roundness": None,
            "seed": random.randint(1, 2**31),
            "version": 1,
            "versionNonce": random.randint(1, 2**31),
            "isDeleted": False,
            "boundElements": [],
            "updated": 1,
            "link": None,
            "locked": False,
            **extra,
        }
        self.elements.append(element)
        return element

    def _text(self, text, x, y, color, size, container=None):
        w, h = text_size(text, size)
        if container:
            x, y = x - w / 2, y - h / 2
        element = self._add(
            "text", x, y, w, h, color,
            text=text,
            originalText=text,
            fontSize=size,
            fontFamily=EXCALIFONT,
            textAlign="center" if container else "left",
            verticalAlign="middle" if container else "top",
            containerId=container["id"] if container else None,
            lineHeight=LINE_HEIGHT,
            autoResize=True,
        )  # fmt: skip
        if container:
            container["boundElements"].append(
                {"id": element["id"], "type": "text"}
            )

    def note(self, text, x, y, color=BLACK, size=16):
        """Free text. x, y is its top left corner."""
        self._text(text, x, y, color, size)

    def title(self, text, x, y, color=ORANGE):
        self.note(text, x, y, color, size=29)

    def box(self, name, text, x, y, w=None, h=56, color=BLACK, fill="transparent"):
        """A labelled box. `name` is what arrows refer to."""
        text_w, text_h = text_size(text)
        w = w or max(150, round(text_w) + 24)
        if text_w > w - 10 or text_h > h - 10:
            self.warnings.append(f"text does not fit box {name!r}")
        rect = self._add(
            "rectangle", x, y, w, h, color,
            backgroundColor=fill, roundness={"type": 3},
        )  # fmt: skip
        self.boxes[name] = rect
        self._text(text, x + w / 2, y + h / 2, color, 16, container=rect)

    def area(self, text, x, y, w, h, color=ORANGE):
        """A dashed outline around related boxes, labelled top left."""
        self._add(
            "rectangle", x, y, w, h, color,
            strokeStyle="dashed", roundness={"type": 3},
        )  # fmt: skip
        self.note(text, x + 16, y + 10, color)

    def arrow(self, start, end, text="", color=BLACK, via=None):
        """Join two boxes. Each end is (box name, side, position along side).

        Sides are left, right, top, bottom; position runs 0 to 1. `via` is one
        (x, y) point the arrow curves through, and where its label sits.
        """
        (p, start_binding), (q, end_binding) = self._end(*start), self._end(*end)
        points = [p, via, q] if via else [p, q]
        relative = [[x - p[0], y - p[1]] for x, y in points]
        xs, ys = zip(*relative)
        arrow = self._add(
            "arrow", p[0], p[1], max(xs) - min(xs), max(ys) - min(ys), color,
            roundness={"type": 2},
            points=relative,
            startArrowhead=None,
            endArrowhead="arrow",
            elbowed=False,
            startBinding=start_binding,
            endBinding=end_binding,
        )  # fmt: skip
        for name in {start[0], end[0]}:
            self.boxes[name]["boundElements"].append(
                {"id": arrow["id"], "type": "arrow"}
            )
        if text:
            middle = via or ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
            text_w, text_h = text_size(text)
            dx, dy = abs(q[0] - p[0]), abs(q[1] - p[1])
            room, needed = (dx, text_w) if dx >= dy else (dy, text_h)
            if not via and room < needed + 40:
                self.warnings.append(f"arrow is too short for label {text!r}")
            self._text(text, *middle, color, 16, container=arrow)

    def _end(self, name, side, position=0.5):
        box = self.boxes[name]
        # Excalidraw reads exactly 0.5 as "aim at the centre", which moves the end.
        position = 0.5001 if position == 0.5 else position
        fx, fy, gap_x, gap_y = {
            "left": (0, position, -ARROW_GAP, 0),
            "right": (1, position, ARROW_GAP, 0),
            "top": (position, 0, 0, -ARROW_GAP),
            "bottom": (position, 1, 0, ARROW_GAP),
        }[side]
        point = (
            box["x"] + fx * box["width"] + gap_x,
            box["y"] + fy * box["height"] + gap_y,
        )
        binding = {
            "elementId": box["id"],
            "mode": "orbit",
            "fixedPoint": [fx, fy],
        }
        return point, binding

    def _labels_overlapping(self):
        texts = [e for e in self.elements if e["type"] == "text"]
        for i, a in enumerate(texts):
            for b in texts[i + 1 :]:
                if (
                    a["x"] < b["x"] + b["width"]
                    and b["x"] < a["x"] + a["width"]
                    and a["y"] < b["y"] + b["height"]
                    and b["y"] < a["y"] + a["height"]
                ):
                    yield f"{a['text']!r} overlaps {b['text']!r}"

    def save(self, path):
        """Write clipboard JSON, then print the size and any layout warnings."""
        with open(path, "w") as f:
            json.dump(
                {
                    "type": "excalidraw/clipboard",
                    "elements": self.elements,
                    "files": {},
                },
                f,
            )
        xs, ys = [], []
        for e in self.elements:
            for px, py in e.get("points", [[0, 0], [e["width"], e["height"]]]):
                xs.append(e["x"] + px)
                ys.append(e["y"] + py)
        print(
            f"{len(self.elements)} elements,"
            f" {max(xs) - min(xs):.0f} x {max(ys) - min(ys):.0f} units"
        )
        for warning in [*self.warnings, *self._labels_overlapping()]:
            print("WARNING:", warning)
