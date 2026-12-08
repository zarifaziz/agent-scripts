"""Cuts a film's music bed from a track, so its drop lands on the film bar asked for.

  .venv/bin/python build_music.py --film <dir> --track rising-forest --bars 39 --drop-bar 32 [--source <wav>]

The track's numbers come from tracks.json; its audio from ~/walkthroughs/.tracks/<track>.wav
(setup.sh downloads it) or --source. Writes <film>/kit/music.wav and <film>/kit/grid.json.

Only whole 8-bar phrases before the drop move: a steady phrase (or a run of them) is repeated to
push the drop later, any phrases are cut to pull it earlier. Of the plans that land the drop,
the one with the fewest joins wins, then the one whose changes sit furthest from the drop (an
early repeat is heard as the song, one just before the drop as a stutter). Joins are on bar lines
with a 12 ms equal-power crossfade, the end gets a 1.5-bar fade. When no plan lands the drop, it
prints the nearest film bars that can be reached; move the payoff there.
"""
import argparse, itertools, json, os, sys, wave
import numpy as np

STUDIO = os.path.dirname(os.path.abspath(__file__))
MAX_JOINS = 4
XFADE, END_FADE_BARS, START_FADE = 0.012, 1.5, 0.005  # seconds, bars, seconds


def runs(phrases, drop, steady_only):
    """Every run of adjacent whole phrases that ends at or before the drop, as (from, to)."""
    before = [p for p in phrases if p['to'] <= drop and (p['steady'] or not steady_only)]
    out = []
    for i in range(len(before)):
        for j in range(i, len(before)):
            if any(before[k]['to'] != before[k + 1]['from'] for k in range(i, j)):
                break
            out.append((before[i]['from'], before[j]['to']))
    return out


def plans(track, bars, drop_bar):
    """Every plan that lands the drop on drop_bar: (joins, distance key, pieces). Pieces are
    (from, to) in track bars, played in order."""
    src = track['drop_bar']
    shift = drop_bar - src
    tail = src + bars - drop_bar  # the track bar the film ends on
    if tail > track['bars']:
        return [], f'{track["id"]} runs out {tail - track["bars"]} bars before a {bars}-bar film ends with the drop on bar {drop_bar}'
    found = []
    if shift == 0:
        found.append((0, (), [(0, tail)]))
    elif shift > 0:
        spans = runs(track['phrases'], src, steady_only=True)
        for n in range(1, MAX_JOINS + 1):
            for combo in itertools.combinations_with_replacement(sorted(spans), n):
                if sum(b - a for a, b in combo) != shift:
                    continue
                pieces, at = [], 0
                for a, b in combo:
                    if b > at:
                        pieces.append((at, b))
                        at = b
                    pieces.append((a, b))
                pieces.append((at, tail))
                found.append((n, tuple(b for _, b in combo), pieces))
    else:
        spans = runs(track['phrases'], src, steady_only=False)
        for n in range(1, 3):
            for combo in itertools.combinations(sorted(spans), n):
                if sum(b - a for a, b in combo) != -shift or any(x[1] > y[0] for x, y in zip(combo, combo[1:])):
                    continue
                pieces, at = [], 0
                for a, b in combo:
                    if a > at:
                        pieces.append((at, a))
                    at = b
                pieces.append((at, tail))
                joins = len(pieces) - 1
                found.append((joins, tuple(b for _, b in combo), pieces))
    return sorted(found, key=lambda p: (p[0], p[1])), None


def nearest(track, bars, drop_bar):
    """The film bars around drop_bar that some plan can land the drop on."""
    reach = [d for d in range(max(1, drop_bar - 32), drop_bar + 33) if d != drop_bar and plans(track, bars, d)[0]]
    below = [d for d in reach if d < drop_bar]
    above = [d for d in reach if d > drop_bar]
    return (below[-1] if below else None), (above[0] if above else None)


def load(path):
    with wave.open(path) as w:
        sr, ch = w.getframerate(), w.getnchannels()
        x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32).reshape(-1, ch) / 32768
    return x, sr, ch


def cut(x, sr, track, pieces, bars):
    bar = 4 * track['beat']
    s = lambda b: int(round((track['first_downbeat'] + b * bar) * sr))
    xf = int(XFADE * sr)
    (a0, b0), rest = pieces[0], pieces[1:]
    out = x[s(a0):s(b0) + xf].copy()
    for a, b in rest:
        nxt = x[s(a):s(b) + xf]
        fade = np.sqrt(np.linspace(0, 1, xf))[:, None]
        out[-xf:] = out[-xf:] * fade[::-1] + nxt[:xf] * fade
        out = np.concatenate([out, nxt[xf:]])
    n = int(round(bars * bar * sr))
    out = out[:n]
    fl = int(END_FADE_BARS * bar * sr)
    out[-fl:] *= np.linspace(1, 0, fl)[:, None] ** 2
    out[: int(START_FADE * sr)] *= np.linspace(0, 1, int(START_FADE * sr))[:, None]
    return out, n


def build(track, source, film, bars, drop_bar):
    found, why = plans(track, bars, drop_bar)
    if why:
        sys.exit(why)
    if not found:
        lo, hi = nearest(track, bars, drop_bar)
        options = ' or '.join(str(d) for d in (lo, hi) if d is not None) or 'none'
        sys.exit(f'the drop of {track["id"]} cannot land on film bar {drop_bar} with whole phrases: the nearest bars are {options}. Move the payoff there.')
    joins, _, pieces = found[0]
    x, sr, ch = load(source)
    out, n = cut(x, sr, track, pieces, bars)
    kit = os.path.join(film, 'kit')
    os.makedirs(kit, exist_ok=True)
    with wave.open(os.path.join(kit, 'music.wav'), 'wb') as w:
        w.setnchannels(ch); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes((np.clip(out, -1, 1) * 32767).astype(np.int16).tobytes())
    bar = 4 * track['beat']
    seams, at = [], 0
    for a, b in pieces[:-1]:
        at += b - a
        seams.append(at * bar)
    grid = dict(bpm=track['bpm'], beat=track['beat'], bar=bar, bars=bars, duration=n / sr, drop_bar=drop_bar, drop=drop_bar * bar,
                seams=seams, source_offset=track['first_downbeat'])
    with open(os.path.join(kit, 'grid.json'), 'w') as f:
        json.dump(grid, f, indent=1)
    return pieces, joins, grid


def describe(pieces):
    lines, at = [], 0
    for a, b in pieces:
        lines.append(f'film bars {at}-{at + b - a} = track bars {a}-{b}')
        at += b - a
    return lines


def main():
    ap = argparse.ArgumentParser(description="Cut a film's music bed so the drop lands on a film bar.")
    ap.add_argument('--film', required=True)
    ap.add_argument('--track', required=True)
    ap.add_argument('--bars', type=int, required=True)
    ap.add_argument('--drop-bar', type=int, required=True)
    ap.add_argument('--source')
    ap.add_argument('--tracks', default=os.path.join(STUDIO, 'tracks.json'))
    o = ap.parse_args()
    if o.bars < 2 or not 1 <= o.drop_bar < o.bars:
        sys.exit(f'--drop-bar must be a bar inside the film, from 1 to {max(o.bars - 1, 1)}; --bars is the film\'s length in bars')
    tracks = {t['id']: t for t in json.load(open(o.tracks))['tracks']}
    if o.track not in tracks:
        sys.exit(f'no track "{o.track}" in tracks.json: pick one of {", ".join(tracks)}')
    track = tracks[o.track]
    home = os.environ.get('WALKTHROUGHS') or os.path.expanduser('~/walkthroughs')
    source = o.source or os.path.join(home, '.tracks', f'{o.track}.wav')
    if not os.path.exists(source):
        sys.exit(f'{source} is missing: run setup.sh to download the tracks')
    pieces, joins, grid = build(track, source, o.film, o.bars, o.drop_bar)
    print('\n'.join(describe(pieces)))
    print(f'{joins} join{"s" if joins != 1 else ""}; the drop lands on film bar {o.drop_bar} ({grid["drop"]:.3f} s); {grid["duration"]:.2f} s')


if __name__ == '__main__':
    main()
