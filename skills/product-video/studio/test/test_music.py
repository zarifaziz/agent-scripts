import json, os, subprocess, wave
import numpy as np
import pytest

from conftest import STUDIO
import analyze
import build_music

PY = os.path.join(STUDIO, '.venv', 'bin', 'python')
TRACKS_DIR = os.path.join(os.environ.get('WALKTHROUGHS') or os.path.expanduser('~/walkthroughs'), '.tracks')
TRACKS = {t['id']: t for t in json.load(open(os.path.join(STUDIO, 'tracks.json')))['tracks']}
RF = TRACKS['rising-forest']
RF_WAV = os.path.join(TRACKS_DIR, 'rising-forest.wav')
no_track = pytest.mark.skipif(not os.path.exists(RF_WAV), reason=f'{RF_WAV} is absent: setup.sh downloads it')


def phrase(a, b, steady=True):
    return {'from': a, 'to': b, 'steady': steady}


# ---------- phrases ----------

def test_phrases_follow_the_energy_changes_and_flag_a_phrase_with_a_gap():
    # Rising Forest's bar energies: A (with a gap at bar 7), B, a breakdown, the drop, then the outro.
    energy = np.array(RF_ENERGY)
    offset, found, drop, ratio = analyze.phrases(energy)
    assert (offset, drop, round(ratio, 2)) == (0, 24, 2.94)
    assert found == [(0, 8, False), (8, 16, True), (16, 24, True), (24, 32, True), (32, 40, True), (40, 48, True)]


def test_phrases_find_a_grid_that_starts_late():
    # two silent bars, then 8-bar sections: quiet, quiet, loud (the drop at bar 18), loud
    energy = np.array([0.01, 0.01] + [0.1] * 16 + [0.22] * 16 + [0.05, 0.0])
    offset, found, drop, _ = analyze.phrases(energy)
    assert (offset, drop) == (2, 18)
    assert [f[:2] for f in found] == [(2, 10), (10, 18), (18, 26), (26, 34)]


def test_a_track_whose_sections_are_off_the_8_bar_grid_is_refused():
    # Torn Threads: quiet from bar 24, still quiet at 33-35, the lift on bar 36; its phrases put the drop on 39
    energy = np.array(TT_ENERGY)[:analyze.audible_bars(np.array(TT_ENERGY))]
    _, _, drop, _ = analyze.phrases(energy)
    assert drop == 39
    with pytest.raises(ValueError, match='^its sections do not sit on one 8-bar grid: the music lifts on bar 36, not on bar 39 where its phrases put the drop. Pick another track.$'):
        analyze.check_grid(energy, drop)
    analyze.check_grid(np.array(RF_ENERGY), 24)


def test_a_lift_later_in_the_drop_phrase_than_the_drop_is_refused():
    # a small step on the drop bar, the real lift k bars later: refused anywhere inside the drop's phrase
    for k in range(1, 9):
        energy = np.array([0.2] * 24 + [0.3] * k + [0.6] * (24 - k))
        if k < 8:
            with pytest.raises(ValueError, match=f'the music lifts on bar {24 + k}, not on bar 24 '):
                analyze.check_grid(energy, 24)
        else:
            analyze.check_grid(energy, 24)


def test_getting_older_the_closest_of_the_six_still_passes():
    # its drop lifts 1.32x, against 1.20x on bar 28 (and 1.40x on bar 25, outside the window)
    analyze.check_grid(np.array(GO_ENERGY), TRACKS['getting-older']['drop_bar'])


def test_analyze_refuses_torn_threads_and_drops_it_from_the_list(monkeypatch):
    # analyze() itself, with the audio steps replaced by Torn Threads' measured bar energies
    monkeypatch.setattr(analyze, 'load', lambda path: (np.zeros(44100), 44100))
    monkeypatch.setattr(analyze, 'grid', lambda x, sr: (0.55648, np.arange(0, 120, 0.55648), 217, 17.5))
    monkeypatch.setattr(analyze, 'downbeat', lambda x, sr, beats, period: (3, np.array(TT_ENERGY)))
    with pytest.raises(ValueError, match='the music lifts on bar 36, not on bar 39'):
        analyze.analyze('torn-threads.wav')
    assert 'torn-threads' not in TRACKS


def test_a_track_ends_at_its_last_bar_with_sound():
    assert analyze.audible_bars(np.array(RF_ENERGY)) == 49
    assert analyze.audible_bars(np.array([0.2] * 60 + [0.05, 0.02, 0.005, 0.0, 0.0])) == 62


TT_ENERGY = [0.197, 0.232, 0.194, 0.223, 0.211, 0.182, 0.183, 0.216, 0.191, 0.185, 0.223, 0.245, 0.16, 0.177, 0.129, 0.179,
             0.175, 0.149, 0.181, 0.141, 0.107, 0.173, 0.164, 0.085, 0.037, 0.102, 0.076, 0.071, 0.076, 0.056, 0.046, 0.052,
             0.088, 0.057, 0.057, 0.072, 0.178, 0.181, 0.173, 0.244, 0.187, 0.167, 0.21, 0.161, 0.187, 0.234, 0.159, 0.208,
             0.065, 0.002, 0.0]

RF_ENERGY = [0.173, 0.175, 0.171, 0.182, 0.174, 0.183, 0.171, 0.067, 0.22, 0.216, 0.199, 0.223, 0.222, 0.224, 0.203, 0.224,
             0.067, 0.074, 0.066, 0.08, 0.072, 0.083, 0.081, 0.104, 0.24, 0.225, 0.219, 0.238, 0.233, 0.23, 0.221, 0.239,
             0.234, 0.231, 0.222, 0.24, 0.234, 0.232, 0.223, 0.238, 0.08, 0.084, 0.069, 0.081, 0.053, 0.067, 0.05, 0.064,
             0.021, 0.002]


# ---------- the solver ----------

def plan(track, bars, drop_bar):
    found, why = build_music.plans(track, bars, drop_bar)
    return why or (found[0][0], found[0][2]) if found else why


def test_rising_forest_repeats_the_steady_phrase_furthest_from_the_drop():
    # 0-8 has a gap, so it is not repeated; of 8-16 and 16-24, 8-16 is further from the drop
    assert plan(RF, 39, 32) == (1, [(0, 16), (8, 16), (16, 31)])


def test_two_adjacent_phrases_repeat_as_one_block_rather_than_two_joins():
    assert plan(RF, 47, 40) == (1, [(0, 24), (8, 24), (24, 31)])


def test_the_drop_moves_earlier_by_cutting_phrases_from_the_start_first():
    assert plan(RF, 30, 16) == (0, [(8, 38)])
    assert plan(RF, 22, 8) == (0, [(16, 38)])


def test_no_change_needs_no_join():
    assert plan(RF, 39, 24) == (0, [(0, 39)])


def test_an_unreachable_bar_names_the_nearest_ones():
    assert build_music.plans(RF, 39, 30)[0] == []
    assert build_music.nearest(RF, 39, 30) == (24, 32)


def test_a_film_longer_than_the_track_says_so():
    assert build_music.plans(RF, 70, 32) == ([], 'rising-forest runs out 13 bars before a 70-bar film ends with the drop on bar 32')


# ---------- tracks.json ----------

def test_every_track_has_what_the_solver_needs():
    for t in TRACKS.values():
        assert set(t) >= {'id', 'title', 'url', 'licence', 'bpm', 'beat', 'first_downbeat', 'bars', 'drop_bar', 'phrases'}, t['id']
        assert 100 <= t['bpm'] <= 125, t['id']
        assert t['url'].startswith('https://assets.mixkit.co/music/'), t['id']
        assert t['licence'] == 'Mixkit Stock Music Free License', t['id']
        assert any(p['from'] == t['drop_bar'] for p in t['phrases']), t['id']
        assert all(p['to'] - p['from'] == 8 for p in t['phrases']), t['id']
        assert any(p['steady'] and p['to'] <= t['drop_bar'] for p in t['phrases']), f"{t['id']} has no steady phrase before its drop"


@no_track
def test_rising_forest_in_tracks_json_is_what_analyze_measures():
    r = analyze.analyze(RF_WAV)
    assert {k: r[k] for k in ('bpm', 'beat', 'first_downbeat', 'bars', 'drop_bar', 'phrases')} == \
        {k: RF[k] for k in ('bpm', 'beat', 'first_downbeat', 'bars', 'drop_bar', 'phrases')}


@no_track
def test_a_39_bar_bed_lands_the_drop_on_bar_32(tmp_path):
    r = subprocess.run([PY, os.path.join(STUDIO, 'build_music.py'), '--film', str(tmp_path), '--track', 'rising-forest',
                        '--bars', '39', '--drop-bar', '32', '--source', RF_WAV],
                       capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert r.stdout == ('film bars 0-16 = track bars 0-16\nfilm bars 16-24 = track bars 8-16\nfilm bars 24-39 = track bars 16-31\n'
                        '1 join; the drop lands on film bar 32 (61.930 s); 75.48 s\n')
    with wave.open(str(tmp_path / 'kit' / 'music.wav')) as w:
        assert round(w.getnframes() / w.getframerate(), 2) == 75.48


def test_the_command_refuses_a_drop_bar_outside_the_film(tmp_path):
    for bars, drop in (('39', '39'), ('39', '0'), ('10', '32'), ('1', '1')):
        r = subprocess.run([PY, os.path.join(STUDIO, 'build_music.py'), '--film', str(tmp_path), '--track', 'rising-forest',
                            '--bars', bars, '--drop-bar', drop], capture_output=True, text=True)
        assert (r.returncode, r.stderr) == (1, f"--drop-bar must be a bar inside the film, from 1 to {max(int(bars) - 1, 1)}; --bars is the film's length in bars\n"), (bars, drop)


def test_analyze_help_prints_its_usage():
    r = subprocess.run([PY, os.path.join(STUDIO, 'analyze.py'), '--help'], capture_output=True, text=True)
    assert (r.returncode, r.stderr, r.stdout.splitlines()[0]) == (0, '', 'usage: analyze.py [-h] [--json JSON] track')
    r = subprocess.run([PY, os.path.join(STUDIO, 'analyze.py')], capture_output=True, text=True)
    assert (r.returncode, r.stderr.splitlines()[-1]) == (2, 'analyze.py: error: the following arguments are required: track')


def test_the_command_explains_an_unreachable_bar_and_a_missing_track(tmp_path):
    src = tmp_path / 'track.wav'
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'sine=f=220:d=2', str(src)], check=True)
    def run(*args):
        return subprocess.run([PY, os.path.join(STUDIO, 'build_music.py'), '--film', str(tmp_path), *args], capture_output=True, text=True)
    r = run('--track', 'rising-forest', '--bars', '39', '--drop-bar', '30', '--source', str(src))
    assert (r.returncode, r.stderr) == (1, 'the drop of rising-forest cannot land on film bar 30 with whole phrases: the nearest bars are 24 or 32. Move the payoff there.\n')
    r = run('--track', 'nope', '--bars', '39', '--drop-bar', '32')
    assert r.returncode == 1 and r.stderr.startswith('no track "nope" in tracks.json: pick one of rising-forest, ')
    r = subprocess.run([PY, os.path.join(STUDIO, 'build_music.py'), '--film', str(tmp_path), '--track', 'rising-forest', '--bars', '39', '--drop-bar', '32'],
                       capture_output=True, text=True, env={**os.environ, 'WALKTHROUGHS': str(tmp_path)})
    assert (r.returncode, r.stderr) == (1, f"{tmp_path}/.tracks/rising-forest.wav is missing: run setup.sh to download the tracks\n")
    r = subprocess.run([PY, os.path.join(STUDIO, 'build_music.py'), '--film', str(tmp_path), '--track', 'rising-forest', '--bars', '39', '--drop-bar', '32'],
                       capture_output=True, text=True, env={**os.environ, 'WALKTHROUGHS': '', 'HOME': str(tmp_path)})
    assert (r.returncode, r.stderr) == (1, f"{tmp_path}/walkthroughs/.tracks/rising-forest.wav is missing: run setup.sh to download the tracks\n")


GO_ENERGY = [0.137, 0.138, 0.141, 0.143, 0.144, 0.144, 0.146, 0.122, 0.188, 0.192, 0.193, 0.194, 0.201, 0.2, 0.197, 0.179,
             0.2, 0.199, 0.198, 0.201, 0.201, 0.204, 0.197, 0.198, 0.055, 0.077, 0.084, 0.096, 0.115, 0.133, 0.14, 0.155,
             0.205, 0.204, 0.208, 0.21, 0.216, 0.214, 0.203, 0.204, 0.206, 0.209, 0.209, 0.208, 0.211, 0.213, 0.207, 0.205,
             0.127, 0.091, 0.065, 0.041, 0.02]
