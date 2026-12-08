"""Measures a track for the music bed: tempo, beat grid, first downbeat, its 8-bar phrases and its drop.

  .venv/bin/python analyze.py <track.wav> [--json out.json]

Run once when a track is added; tracks.json keeps the result. numpy only.

Phase comes from kick (low-band, <150 Hz) onsets, not full-band flux: on this kind of track the
hats sit off the beat and pull a full-band comb half a beat. Phrases are 8 bars, on the grid
offset where bar energy changes most at phrase starts. A phrase is steady when no bar in it
falls far below its middle (a phrase with a gap or a fade would show the join when repeated);
build_music.py repeats only steady phrases. The drop is the phrase start with the largest jump in
energy over the phrase before it.
"""
import argparse, sys, json, wave
import numpy as np

PHRASE = 8  # bars
STEADY = 0.6  # a steady phrase has no bar under this share of its median bar energy


def load(path):
    with wave.open(path) as w:
        sr, n, ch = w.getframerate(), w.getnframes(), w.getnchannels()
        x = np.frombuffer(w.readframes(n), dtype=np.int16).astype(np.float32) / 32768
    return x.reshape(-1, ch).mean(1), sr


def low_onsets(x, sr, hop=256, win=2048):
    frames = np.lib.stride_tricks.sliding_window_view(x, win)[::hop] * np.hanning(win)
    mag = np.abs(np.fft.rfft(frames, axis=1))
    low = mag[:, : int(150 * win / sr) + 1].sum(1)
    flux = np.maximum(np.diff(low, prepend=low[0]), 0)
    fps = sr / hop
    # local maxima above an adaptive threshold = kick onsets (frame centre correction)
    thr = np.convolve(flux, np.ones(int(fps)) / int(fps), 'same') * 2.5 + 1e-3
    peaks = [i for i in range(1, len(flux) - 1) if flux[i] > thr[i] and flux[i] >= flux[i - 1] and flux[i] > flux[i + 1]]
    return np.array(peaks) / fps + win / 2 / sr, flux, fps


def grid(x, sr):
    """(beat period, first beat, beat times, kicks used, grid residual in ms)."""
    kicks, flux, fps = low_onsets(x, sr)
    # tempo: autocorrelation of the kick envelope, 90-140 BPM
    f = flux - flux.mean()
    ac = np.correlate(f, f, 'full')[len(f) - 1:]
    lags = np.arange(int(fps * 60 / 140), int(fps * 60 / 90) + 1)
    lag = lags[np.argmax(ac[lags])]
    a, b, c = ac[lag - 1], ac[lag], ac[lag + 1]
    period = (lag + 0.5 * (a - c) / (a - 2 * b + c)) / fps
    # least-squares fit of kick times to an integer grid
    for _ in range(3):
        k = np.round((kicks - kicks[0]) / period)
        res = kicks - (kicks[0] + k * period)
        ok = np.abs(res - np.median(res)) < 0.03
        period, t0 = np.polyfit(k[ok], kicks[ok], 1)
    beat0 = t0 - np.floor(t0 / period) * period
    beats = np.arange(beat0, len(x) / sr, period)
    resid_ms = float(np.std((kicks[ok] - t0) - np.round((kicks[ok] - t0) / period) * period) * 1000)
    return period, beats, int(ok.sum()), resid_ms


def downbeat(x, sr, beats, period):
    """(beat index of the first downbeat, bar energies from it): the bar phase on which the
    biggest jump in energy falls on a bar line."""
    rms = np.sqrt(np.convolve(x ** 2, np.ones(sr // 20) / (sr // 20), 'same'))
    beat_rms = np.array([rms[int(b * sr):int((b + period) * sr)].mean() for b in beats[:-1]])
    best = None
    for ph in range(4):
        br = beat_rms[ph: ph + (len(beat_rms) - ph) // 4 * 4].reshape(-1, 4).mean(1)
        for i in range(2, len(br) - 1):
            r = br[i] / max(br[i - 2:i].mean(), 1e-6)
            if best is None or r > best[0]:
                best = (r, ph, br)
    return best[1], best[2]


def phrases(bar_rms):
    """(offset, [(from, to, steady)], drop bar, drop ratio) on the 8-bar grid that fits best."""
    n = len(bar_rms)
    # floored, so the silence after a fade-out does not outweigh every real change
    log = np.log(np.maximum(bar_rms, 0.05 * np.median(bar_rms)))
    def change(at):
        return abs(log[at:at + 2].mean() - log[max(at - 2, 0):at].mean()) if 0 < at < n - 1 else 0.0
    offset = max(range(PHRASE), key=lambda o: sum(change(b) for b in range(o, n, PHRASE)))
    found = []
    for start in range(offset, n - PHRASE + 1, PHRASE):
        bars = bar_rms[start:start + PHRASE]
        found.append((start, start + PHRASE, bool(bars.min() >= STEADY * np.median(bars))))
    drop, ratio = None, 0.0
    for (a, _, _), (b, e, _) in zip(found, found[1:]):
        r = float(bar_rms[b:e].mean() / max(bar_rms[a:b].mean(), 1e-6))
        if r > ratio:
            drop, ratio = b, r
    return offset, found, drop, ratio


def audible_bars(bar_rms):
    """Bars up to the last one with sound in it: a fade into silence is not part of the track."""
    loud = np.nonzero(bar_rms >= 0.05 * np.median(bar_rms))[0]
    return int(loud[-1]) + 1


def check_grid(bar_rms, drop):
    """Raises when the biggest single-bar lift from half a phrase before the drop to the end of its phrase
    is not on the drop: the track's sections then do not sit on one 8-bar grid, and a bed cut on its
    phrases would land the payoff before or after the music lifts."""
    near = range(max(1, drop - PHRASE // 2), min(drop + PHRASE, len(bar_rms)))
    lifts = {b: bar_rms[b] / max(bar_rms[b - 1], 1e-6) for b in near}
    biggest = max(lifts, key=lifts.get)
    if biggest != drop:
        raise ValueError(f'its sections do not sit on one 8-bar grid: the music lifts on bar {biggest}, not on bar {drop} '
                         f'where its phrases put the drop. Pick another track.')


def analyze(path):
    x, sr = load(path)
    period, beats, kicks_used, resid_ms = grid(x, sr)
    down, bar_rms = downbeat(x, sr, beats, period)
    bar_rms = bar_rms[:audible_bars(bar_rms)]
    offset, found, drop_bar, drop_ratio = phrases(bar_rms)
    check_grid(bar_rms, drop_bar)
    first_downbeat = float(beats[down])
    return dict(duration=round(len(x) / sr, 3), bpm=round(60 / period, 3), beat=round(float(period), 5),
                grid_residual_ms=round(resid_ms, 1), kicks_used=kicks_used,
                first_downbeat=round(first_downbeat, 3), bars=len(bar_rms),
                phrases=[{'from': a, 'to': b, 'steady': s} for a, b, s in found],
                drop_bar=drop_bar, drop_ratio=round(drop_ratio, 2),
                bar_energy=[round(float(v), 3) for v in bar_rms])


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description='Measures a track for the music bed: tempo, grid, phrases and drop.')
    ap.add_argument('track', help='the track as a wav')
    ap.add_argument('--json', help='also write every measure, bar energies included, to this file')
    o = ap.parse_args()
    try:
        r = analyze(o.track)
    except ValueError as e:
        sys.exit(f'{o.track}: {e}')
    if o.json:
        json.dump(r, open(o.json, 'w'), indent=1)
    print(json.dumps({k: v for k, v in r.items() if k not in ('bar_energy', 'phrases')}))
    print('phrases', ' '.join(f"{p['from']}-{p['to']}{'' if p['steady'] else '(not steady)'}" for p in r['phrases']))
