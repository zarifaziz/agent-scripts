"""The fixture film end to end: validate, stills against goldens, render, checks, compare.

UPDATE_GOLDENS=1 rewrites the goldens from this run (npm run goldens); look at them first.
"""
import os, subprocess
import pytest

from conftest import STUDIO, node
import compare

GOLDENS = os.path.join(STUDIO, 'test', 'goldens')
STILLS = ['bar-01', 'bar-02', 'bar-03', 'bar-04', 'bar-05', 'bar-06', 'payoff']
FORMATS = {'16:9': '16x9', '1:1': '1x1'}
PY = os.path.join(STUDIO, '.venv', 'bin', 'python')


def checks_lines(answer_size):
    # the answer landing on beat 17 is a change inside the payoff shot that no cut declares
    return [
        'single-frame pops (t, jump, return): none',
        'declared cuts: 2; hard changes: 2',
        f'hard changes no cut declares (t, size, beat), for the critique: [(8.5, {answer_size}, 17.0)]',
        'holds over 2 bars (beats): none',
        'lines that leave before they have risen, for the critique: none',
    ]


CHECKS = {'16:9': checks_lines(5.1), '1:1': checks_lines(9.0)}
STRIPS = {'16:9': '2 cuts + 7 moves', '1:1': '2 cuts + 6 moves'}


def grey(path):
    p = compare.probe(path)
    return next(compare.frames(path, p['width'], p['height']))


def test_validate(fixture_film):
    assert node('validate.mjs', fixture_film).stdout == 'OK\n'


@pytest.mark.parametrize('fmt', FORMATS)
def test_stills_match_goldens(fixture_film, fmt, tmp_path):
    tag = FORMATS[fmt]
    r = node('render.mjs', '--film', fixture_film, '--format', fmt, '--stills', 'bars', '--twice', '--out', str(tmp_path))
    assert r.stdout == f'wrote 7 stills and sheet.png to {tmp_path / "stills"} (each identical on a second seek)\n'
    golden_dir = os.path.join(GOLDENS, tag)
    if os.environ.get('UPDATE_GOLDENS'):
        os.makedirs(golden_dir, exist_ok=True)
        for name in STILLS:
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(tmp_path / 'stills' / f'{name}.png'), '-vf', 'format=gray',
                            os.path.join(golden_dir, f'{name}.png')], check=True)
    scores = {}
    for name in STILLS:
        frame, tiles = compare.scores(grey(str(tmp_path / 'stills' / f'{name}.png')), grey(os.path.join(golden_dir, f'{name}.png')))
        scores[name] = (round(frame, 5), round(float(tiles.min()), 5))
    assert [n for n, (f, t) in scores.items() if f < 0.999 or t < 0.98] == [], f'SSIM (frame, worst tile) against the goldens: {scores}'


@pytest.mark.parametrize('fmt', FORMATS)
def test_render_then_checks(fixture_film, fmt, tmp_path):
    video = str(tmp_path / f'film-{FORMATS[fmt]}.mp4')
    r = node('render.mjs', '--film', fixture_film, '--format', fmt, '--out', video)
    assert r.stdout.splitlines()[-1].startswith(f'wrote {video}: 360 frames, 12.00s, loudness in ')
    assert compare.probe(video)['frames'] == 360
    c = subprocess.run([PY, os.path.join(STUDIO, 'checks.py'), fixture_film, '--format', fmt, '--video', video],
                       capture_output=True, text=True)
    assert c.returncode == 0, c.stdout + c.stderr
    out = tmp_path / f'film-{FORMATS[fmt]}'
    lines = c.stdout.splitlines()
    assert lines[0] == f'frames 360  duration 12.00s  ({out})'
    assert lines[-2].startswith('audio: Integrated loudness: I: -14.0 LUFS')
    assert lines[1:-2] + lines[-1:] == CHECKS[fmt] + [f'strips: {STRIPS[fmt]} in {out / "strips"}', 'checks passed']
    assert sorted(os.listdir(out)) == ['contact.png', 'phone.png', 'strips']
