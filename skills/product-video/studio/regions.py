"""Finds the part of the screen that changed at each key moment of a take, and marks it.

  .venv/bin/python regions.py <film>/rec/<take> --moments 4.2,9.8+3,15.0

For each moment it compares the frame 0.5 s before with the frame 1 s after (or, written s+n, n s
after, for a change that takes longer to finish), ignores changed
areas smaller than 30x30 px (the cursor), and writes the bounding box of the rest to the take's
events.json as marks moment-1 ... moment-n, in the CSS px timeline rects use. A timeline can
then frame it with on: 'moment-1'.
"""
import argparse, json, os, subprocess, sys
from collections import deque
import numpy as np

BEFORE, AFTER = 0.5, 1.0  # seconds either side of a moment
SMALL = 30  # px: changed areas under this in both directions are the cursor
CELL = 4  # px: changes are grouped on a grid this coarse
THRESHOLD = 24  # grey levels: smaller changes are compression noise


def frame_at(frames, t):
    """The last frame at or before t (the first frame for t before it)."""
    best = frames[0]
    for f in frames:
        if f['t'] <= t:
            best = f
    return best


def source(take, meta, frame):
    """ffmpeg input arguments for one frame: its JPEG, or frame i of a packed take's video."""
    video = meta.get('video')
    if not video:
        return ['-i', os.path.join(take, frame['file'])]
    # half a frame early: the first frame at or after that time is frame i
    return ['-ss', f"{max(frame['i'] - 0.5, 0) / video['fps']:.6f}", '-i', os.path.join(take, video['file'])]


def grey(inputs, w, h):
    raw = subprocess.run(['ffmpeg', '-v', 'error', *inputs, '-frames:v', '1', '-vf', f'scale={w}:{h}:flags=area,format=gray', '-f', 'rawvideo', '-'],
                         capture_output=True).stdout
    if len(raw) != w * h:
        sys.exit(f'{inputs[-1]} could not be decoded')
    return np.frombuffer(raw, np.uint8).reshape(h, w).astype(np.int16)


def changed_box(a, b):
    """Bounding box (x, y, w, h) in px of every changed area at least SMALL px wide or tall, or None.
    Changes are joined into areas on a CELL grid, but each area's size and box come from its own
    changed pixels, so the 30x30 cutoff is measured in real pixels."""
    h, w = a.shape
    changed = np.abs(a - b) > THRESHOLD
    gh, gw = -(-h // CELL), -(-w // CELL)
    padded = np.zeros((gh * CELL, gw * CELL), bool)
    padded[:h, :w] = changed
    cells = padded.reshape(gh, CELL, gw, CELL).any(axis=(1, 3))
    labels = np.zeros((gh, gw), int)
    count = 0
    for r0, c0 in zip(*np.nonzero(cells)):
        if labels[r0, c0]:
            continue
        count += 1
        labels[r0, c0] = count
        queue = deque([(r0, c0)])
        while queue:
            r, c = queue.popleft()
            for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                rr, cc = r + dr, c + dc
                if 0 <= rr < gh and 0 <= cc < gw and cells[rr, cc] and not labels[rr, cc]:
                    labels[rr, cc] = count
                    queue.append((rr, cc))
    if not count:
        return None
    ys, xs = np.nonzero(changed)
    area = labels[ys // CELL, xs // CELL]
    big = 2 ** 31
    x0 = np.full(count + 1, big); y0 = np.full(count + 1, big); x1 = np.full(count + 1, -1); y1 = np.full(count + 1, -1)
    np.minimum.at(x0, area, xs); np.minimum.at(y0, area, ys)
    np.maximum.at(x1, area, xs); np.maximum.at(y1, area, ys)
    keep = [i for i in range(1, count + 1) if x1[i] - x0[i] + 1 >= SMALL or y1[i] - y0[i] + 1 >= SMALL]
    if not keep:
        return None
    bx0, by0 = int(min(x0[i] for i in keep)), int(min(y0[i] for i in keep))
    bx1, by1 = int(max(x1[i] for i in keep)), int(max(y1[i] for i in keep))
    return bx0, by0, bx1 - bx0 + 1, by1 - by0 + 1


def regions(take, moments, afters=None):
    """Marks moment-1 ... moment-n in the take's events.json; returns {name: mark or None}."""
    afters = afters or [AFTER] * len(moments)
    frames = json.load(open(os.path.join(take, 'frames.json')))
    events_path = os.path.join(take, 'events.json')
    events = json.load(open(events_path)) if os.path.exists(events_path) else {'events': [], 'marks': {}}
    vw, vh = frames['viewport']['width'], frames['viewport']['height']
    found = {}
    for i, m in enumerate(moments, 1):
        a = grey(source(take, frames, frame_at(frames['frames'], m - BEFORE)), vw, vh)
        b = grey(source(take, frames, frame_at(frames['frames'], m + afters[i - 1])), vw, vh)
        box = changed_box(a, b)
        name = f'moment-{i}'
        found[name] = None if box is None else {'t': m, 'x': box[0], 'y': box[1], 'w': box[2], 'h': box[3]}
        if box is not None:
            events.setdefault('marks', {})[name] = found[name]
        else:
            events.get('marks', {}).pop(name, None)
    text = json.dumps(events, indent=1)
    with open(events_path, 'w') as f:
        f.write(text)
    return found


def main():
    ap = argparse.ArgumentParser(description='Mark the region that changed at each key moment of a take.')
    ap.add_argument('take')
    ap.add_argument('--moments', required=True, help='seconds into the take, comma separated; s+n compares n s after (default 1)')
    o = ap.parse_args()
    try:
        pairs = [(x.split('+') + [str(AFTER)])[:2] for x in o.moments.split(',')]
        moments, afters = [float(m) for m, _ in pairs], [float(a) for _, a in pairs]
    except ValueError:
        sys.exit(f'--moments takes seconds like 4.2,9.8+3; "{o.moments}" is not that')
    for name, mark in regions(o.take, moments, afters).items():
        if mark is None:
            print(f'{name}: nothing larger than the cursor changed around {mark_time(name, moments):.2f} s')
        else:
            print(f"{name}: x {mark['x']} y {mark['y']} w {mark['w']} h {mark['h']} (at {mark['t']} s)")


def mark_time(name, moments):
    return moments[int(name.split('-')[1]) - 1]


if __name__ == '__main__':
    main()
