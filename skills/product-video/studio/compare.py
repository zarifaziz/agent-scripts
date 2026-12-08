"""Compares two renders of a film (or two stills) frame by frame.

  .venv/bin/python compare.py <a.mp4> <b.mp4> [--frame-min 0.995] [--tile-min 0.96] [--lu 0.1]

First both must have the same frame count (ffprobe -count_frames), size and frame rate. Then
both are decoded to grey and scored with SSIM per frame and per tile, on an 8x8 grid (240x135
tiles at 1920x1080). A missing word or a shifted camera barely moves a whole-frame score but
drops its tile well below the tile bar, so the tile bar is what catches it. The default bars
are test 1a's: a sequential render's words and zoomed footage carry Chromium's raster history,
so this engine (the same frame for the same t, whatever came before) scores down to 0.9959 per
frame and 0.9656 per tile against film-v2. When both have sound, their integrated loudness
must match to --lu; when only one has, it fails. Exit 0 when every bar is met.
"""
import argparse, json, subprocess, sys
import numpy as np

GRID = 8
WIN = 7
C1, C2 = (0.01 * 255) ** 2, (0.03 * 255) ** 2


def run(*a):
    return subprocess.run(a, capture_output=True, text=True)


def probe(path):
    out = run('ffprobe', '-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,width,height,nb_read_frames,r_frame_rate',
              '-of', 'json', path)
    if out.returncode != 0:
        sys.exit(f'{path} could not be read: {out.stderr.strip()}')
    streams = json.loads(out.stdout)['streams']
    video = next(s for s in streams if s['codec_type'] == 'video')
    num, den = video.get('r_frame_rate', '30/1').split('/')
    return {'width': video['width'], 'height': video['height'], 'frames': int(video.get('nb_read_frames', 1)),
            'fps': int(num) / int(den) if int(den) else 30.0,
            'audio': any(s['codec_type'] == 'audio' for s in streams)}


def frames(path, w, h):
    """Grey frames of a video or still, one at a time."""
    p = subprocess.Popen(['ffmpeg', '-v', 'error', '-i', path, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], stdout=subprocess.PIPE)
    size = w * h
    while True:
        buf = p.stdout.read(size)
        if len(buf) < size:
            break
        yield np.frombuffer(buf, np.uint8).reshape(h, w).astype(np.float64)
    p.wait()


def box_mean(x):
    """Mean over a WIN x WIN window centred on every pixel (edges reflected)."""
    x = np.pad(x, WIN // 2, mode='reflect')
    c = np.zeros((x.shape[0] + 1, x.shape[1] + 1))
    c[1:, 1:] = x.cumsum(0).cumsum(1)
    return (c[WIN:, WIN:] - c[:-WIN, WIN:] - c[WIN:, :-WIN] + c[:-WIN, :-WIN]) / (WIN * WIN)


def ssim_map(a, b):
    ma, mb = box_mean(a), box_mean(b)
    va = box_mean(a * a) - ma * ma
    vb = box_mean(b * b) - mb * mb
    cov = box_mean(a * b) - ma * mb
    return ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2))


def scores(a, b):
    """(whole-frame SSIM, GRID x GRID array of tile SSIMs)."""
    m = ssim_map(a, b)
    h, w = m.shape
    tiles = m[: h - h % GRID, : w - w % GRID].reshape(GRID, h // GRID, GRID, w // GRID).mean(axis=(1, 3))
    return float(m.mean()), tiles


def loudness(path):
    out = run('ffmpeg', '-hide_banner', '-i', path, '-af', 'ebur128', '-f', 'null', '-').stderr
    i = out.rfind('I:')
    return float(out[i:].split()[1])


def compare(a, b, frame_min=0.995, tile_min=0.96, lu=0.1):
    """Prints the comparison and returns the list of failures (empty when it passes)."""
    pa, pb = probe(a), probe(b)
    print(f"frames: {pa['frames']} and {pb['frames']}")
    if pa['frames'] != pb['frames']:
        return [f"frame counts differ: {pa['frames']} and {pb['frames']}"]
    if (pa['width'], pa['height']) != (pb['width'], pb['height']):
        return [f"sizes differ: {pa['width']}x{pa['height']} and {pb['width']}x{pb['height']}"]
    if abs(pa['fps'] - pb['fps']) > 1e-6:
        return [f"frame rates differ: {pa['fps']:g} and {pb['fps']:g}"]
    w, h = pa['width'], pa['height']
    worst_frame, worst_tile, total, n = (2.0, -1), (2.0, -1, 0, 0), 0.0, 0
    for i, (fa, fb) in enumerate(zip(frames(a, w, h), frames(b, w, h))):
        f, tiles = scores(fa, fb)
        total += f
        n += 1
        if f < worst_frame[0]:
            worst_frame = (f, i)
        r, c = np.unravel_index(tiles.argmin(), tiles.shape)
        if tiles[r, c] < worst_tile[0]:
            worst_tile = (float(tiles[r, c]), i, int(r), int(c))
    fps = pa['fps']
    print(f'frame SSIM: min {worst_frame[0]:.5f} at frame {worst_frame[1]} ({worst_frame[1] / fps:.2f} s), mean {total / n:.5f} (bar {frame_min})')
    print(f'tile SSIM: min {worst_tile[0]:.5f} at frame {worst_tile[1]}, tile row {worst_tile[2]} col {worst_tile[3]} '
          f'({w // GRID}x{h // GRID} tiles, bar {tile_min})')
    failures = []
    if worst_frame[0] < frame_min:
        failures.append(f'frame {worst_frame[1]} scores {worst_frame[0]:.5f}, under {frame_min}')
    if worst_tile[0] < tile_min:
        failures.append(f'frame {worst_tile[1]} tile row {worst_tile[2]} col {worst_tile[3]} scores {worst_tile[0]:.5f}, under {tile_min}')
    if pa['audio'] != pb['audio']:
        failures.append(f"only {a if pa['audio'] else b} has sound")
    elif pa['audio']:
        la, lb = loudness(a), loudness(b)
        print(f'loudness: {la:.1f} and {lb:.1f} LUFS (bar {lu} LU)')
        if abs(la - lb) > lu + 1e-9:
            failures.append(f'loudness differs by {abs(la - lb):.2f} LU')
    return failures


def main():
    ap = argparse.ArgumentParser(description='Compare two renders frame by frame.')
    ap.add_argument('a')
    ap.add_argument('b')
    ap.add_argument('--frame-min', type=float, default=0.995)
    ap.add_argument('--tile-min', type=float, default=0.96)
    ap.add_argument('--lu', type=float, default=0.1)
    o = ap.parse_args()
    failures = compare(o.a, o.b, o.frame_min, o.tile_min, o.lu)
    for f in failures:
        print(f'FAIL: {f}')
    print('PASS' if not failures else 'FAIL')
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
