"""Self-checks on a rendered film.

  .venv/bin/python checks.py <film> --format 16:9|1:1 [--timeline <path>] [--video <file>] [--out <dir>]

--timeline  default <film>/timeline.mjs (read through timeline-json.mjs, so it is the engine's file)
--video     default <film>/out/film-16x9.mp4 (or film-1x1.mp4)
--out       default: the video's path without .mp4, e.g. out/film-16x9/

contact.png  one frame per bar (5 per row)
phone.png    every line once its last word has settled (a shot with no line: its last
             beat), scaled to a 390 px phone width, 4 per row
pop scan     single-frame jumps: a frame that differs from both neighbours
             while the neighbours match each other
cuts         every hard change, checked against the cuts the timeline declares
holds        stretches longer than 2 bars where nothing on screen changes
strips/      12 frames around every hard cut and every camera move, tiled,
             to catch stutter, slides and soft text a contact sheet misses
audio        integrated loudness

Fails (exit 1) on any pop, a declared cut off its beat, loudness outside -14 +-0.5 LUFS,
or a hold over 2 bars that the timeline's `holds` does not cover. The end card's own hold, from
the last of its line and logos to start rising until the end, counts as listed.
"""
import argparse, json, os, subprocess, sys, tempfile
import numpy as np

STUDIO = os.path.dirname(os.path.abspath(__file__))
LUFS, LUFS_TOL = -14.0, 0.5
NEAR, ON_BEAT = 3, 1  # frames: a hard change this close belongs to a cut; this close is on its beat
HOLD_SLACK = 0.5  # beats a listed hold may miss a detected one by, at each end


def run(*a):
    return subprocess.run(a, capture_output=True, text=True)


def load_timeline(path, grid_path):
    """The timeline as the engine resolves it (timeline-json.mjs): raw fields plus `resolved`."""
    out = run('node', os.path.join(STUDIO, 'timeline-json.mjs'), path, grid_path)
    if out.returncode != 0:
        sys.exit(f'{path} could not be loaded: {out.stderr.strip()}')
    return json.loads(out.stdout)


def cut_failures(declared, hard, beat, fps):
    """Declared cuts (beats) with a hard change (seconds) within NEAR frames, none of them within
    ON_BEAT frames of the beat. A declared cut with no hard change near it passes."""
    eps = 1e-6
    failures = []
    for b in declared:
        t = b * beat
        near = [h for h in hard if abs(h - t) <= NEAR / fps + eps]
        if near and not any(abs(h - t) <= ON_BEAT / fps + eps for h in near):
            failures.append((b, near))
    return failures


def undeclared(declared, hard, beat, fps):
    """Hard changes (seconds) that no declared cut accounts for."""
    return [h for h in hard if not any(abs(h - b * beat) <= NEAR / fps + 1e-6 for b in declared)]


def uncovered_holds(detected, listed):
    """Detected holds ([from, to] beats) that no listed hold covers to within HOLD_SLACK at each end."""
    return [h for h in detected if not any(a - HOLD_SLACK <= h[0] and h[1] <= b + HOLD_SLACK for a, b, *_ in listed)]


def listed_holds(timeline):
    """The timeline's `holds`, plus the end card's own hold: its line never exits, so it holds by design."""
    end = timeline['resolved']['endHold']
    return timeline.get('holds', []) + ([[*end, 'the end card']] if end else [])


def scan(fr, fps):
    """(pops, hard changes, still runs, camera moves) from small grey frames."""
    d = np.abs(np.diff(fr, axis=0)).mean(axis=(1, 2))  # d[i] = change from frame i to i+1
    pops = []
    for i in range(1, len(fr) - 1):
        a, b = d[i - 1], d[i]  # into frame i, out of frame i
        back = np.abs(fr[i + 1] - fr[i - 1]).mean()
        if a > 6 and b > 6 and back < 0.35 * min(a, b):
            pops.append((round(i / fps, 3), round(float(a), 1), round(float(back), 1)))
    # a hard change = a frame step much bigger than the steps around it (cuts, not moves)
    loc = np.array([np.median(d[max(0, i - 4):i + 5]) for i in range(len(d))])
    hard = [(i + 1) / fps for i in range(len(d)) if d[i] > 2.5 and d[i] > 4 * loc[i]]
    sizes = {(i + 1) / fps: round(float(d[i]), 1) for i in range(len(d))}
    return pops, hard, sizes, runs(d < 0.15), [(i + j) // 2 for i, j in runs((d > 0.4) & (d < 2.5)) if j - i >= 6]


def runs(mask):
    out, i = [], 0
    while i < len(mask):
        if mask[i]:
            j = i
            while j < len(mask) and mask[j]:
                j += 1
            out.append((i, j))
            i = j
        else:
            i += 1
    return out


def probe(video):
    out = run('ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate', '-of', 'json', video)
    if out.returncode != 0:
        sys.exit(f'{video} could not be read: {out.stderr.strip()}')
    s = json.loads(out.stdout)['streams'][0]
    num, den = s['r_frame_rate'].split('/')
    return s['width'], s['height'], round(int(num) / int(den))


def sheets(video, out, grid, moments, size):
    w, h = size
    bar, beat = grid['bar'], grid['beat']
    rows = -(-grid['bars'] // 5)
    run('ffmpeg', '-v', 'error', '-y', '-i', video, '-vf',
        f"select='isnan(prev_selected_t)+gte(t-prev_selected_t\\,{bar - 0.01:.4f})',setpts=N/TB,scale=384:-2,tile=5x{rows}:padding=4:color=white",
        '-frames:v', '1', '-fps_mode', 'vfr', os.path.join(out, 'contact.png'))
    ph = round(390 * h / w / 2) * 2
    with tempfile.TemporaryDirectory() as tmp:
        tiles = []
        for k, b in enumerate(moments):
            o = os.path.join(tmp, f'{k}.png')
            run('ffmpeg', '-v', 'error', '-y', '-ss', f'{b * beat:.3f}', '-i', video, '-frames:v', '1', '-vf', f'scale=390:{ph}', o)
            tiles.append(o)
        args = sum([['-i', t] for t in tiles], [])
        layout = '|'.join(f'{(i % 4) * 390}_{(i // 4) * ph}' for i in range(len(tiles)))
        graph = '[0]null' if len(tiles) == 1 else ''.join(f'[{i}]' for i in range(len(tiles))) + f'xstack=inputs={len(tiles)}:layout={layout}:fill=white'
        run('ffmpeg', '-v', 'error', '-y', *args, '-filter_complex', graph, os.path.join(out, 'phone.png'))


def strips(video, out, centres, fps):
    os.makedirs(os.path.join(out, 'strips'), exist_ok=True)
    for kind, frames in centres:
        for c in frames:
            t0 = max(0, c - 6) / fps
            run('ffmpeg', '-v', 'error', '-y', '-ss', f'{t0:.3f}', '-i', video, '-frames:v', '12',
                '-vf', 'scale=480:-2,tile=6x2:padding=4:color=white', os.path.join(out, 'strips', f'{kind}-{c / fps:06.2f}.png'))


def loudness(video):
    out = run('ffmpeg', '-hide_banner', '-i', video, '-af', 'ebur128=peak=true', '-f', 'null', '-').stderr
    i = out.rfind('Integrated loudness')
    summary = ' '.join(out[i:].split('[')[0].split())
    return float(summary.split('I:')[1].split()[0]), summary


def main():
    ap = argparse.ArgumentParser(description='Self-checks on a rendered film.')
    ap.add_argument('film')
    ap.add_argument('--format', default='16:9', choices=['16:9', '1:1'])
    ap.add_argument('--timeline')
    ap.add_argument('--video')
    ap.add_argument('--out')
    o = ap.parse_args()
    tag = o.format.replace(':', 'x')
    video = o.video or os.path.join(o.film, 'out', f'film-{tag}.mp4')
    out = o.out or os.path.splitext(video)[0]
    if not os.path.exists(video):
        sys.exit(f'{video} does not exist: render the film first')
    os.makedirs(out, exist_ok=True)
    grid_path = os.path.join(o.film, 'kit', 'grid.json')
    timeline = load_timeline(o.timeline or os.path.join(o.film, 'timeline.mjs'), grid_path)
    grid = json.load(open(grid_path))
    beat = grid['beat']
    moments, short = timeline['resolved']['phone']['moments'], timeline['resolved']['phone']['short']
    w, h, fps = probe(video)

    sheets(video, out, grid, moments, (w, h))
    sw, sh = 192, round(192 * h / w / 2) * 2
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', video, '-vf', f'scale={sw}:{sh},format=gray', '-f', 'rawvideo', '-'], capture_output=True).stdout
    fr = np.frombuffer(raw, np.uint8).reshape(-1, sh, sw).astype(np.float32)
    pops, hard, sizes, still, moves = scan(fr, fps)
    holds = [(round(i / fps / beat, 2), round(j / fps / beat, 2)) for i, j in still if (j - i) / fps > 2 * grid['bar']]
    strips(video, out, (('cut', [round(t * fps) for t in hard]), ('move', moves)), fps)

    declared = timeline['resolved']['cuts']
    off = cut_failures(declared, hard, beat, fps)
    loose = undeclared(declared, hard, beat, fps)
    bare = uncovered_holds(holds, listed_holds(timeline))
    lufs, summary = loudness(video)

    print(f'frames {len(fr)}  duration {len(fr) / fps:.2f}s  ({out})')
    print('single-frame pops (t, jump, return):', pops or 'none')
    print(f'declared cuts: {len(declared)}; hard changes: {len(hard)}')
    for b, near in off:
        print(f"  cut on beat {b} ({b * beat:.3f} s) is off its beat: the change lands at {', '.join(f'{t:.3f} s' for t in near)}")
    print('hard changes no cut declares (t, size, beat), for the critique:', [(round(t, 3), sizes[t], round(t / beat, 2)) for t in loose] or 'none')
    print('holds over 2 bars (beats):', holds or 'none')
    for a, b in bare:
        print(f'  hold from beat {a} to {b} is not in the timeline\'s holds: add it with its reason, or give the picture something to do')
    print('lines that leave before they have risen, for the critique:', short or 'none')
    print(f'strips: {len(hard)} cuts + {len(moves)} moves in {os.path.join(out, "strips")}')
    print('audio:', summary)

    failures = []
    if pops:
        failures.append(f'{len(pops)} single-frame pop(s)')
    if off:
        failures.append(f'{len(off)} declared cut(s) off the beat')
    if abs(lufs - LUFS) > LUFS_TOL:
        failures.append(f'loudness {lufs} LUFS, not {LUFS} +-{LUFS_TOL}')
    if bare:
        failures.append(f'{len(bare)} hold(s) not in holds')
    print('checks passed' if not failures else 'checks failed: ' + '; '.join(failures))
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
