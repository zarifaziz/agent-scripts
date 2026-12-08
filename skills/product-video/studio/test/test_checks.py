import os, subprocess
import pytest

from conftest import STUDIO
import checks

FPS, BEAT = 30, 0.5
PY = os.path.join(STUDIO, '.venv', 'bin', 'python')
FIXTURE = os.path.join(STUDIO, 'test', 'fixture', 'timeline.mjs')


def frame(n):
    """The time of frame n, where a change between frames n-1 and n is reported."""
    return n / FPS


def fixture_grid(path):
    grid = subprocess.run(['node', '-e', "import('./test/fixture.mjs').then((m) => console.log(JSON.stringify(m.GRID)))"],
                          capture_output=True, text=True, cwd=STUDIO, check=True).stdout
    path.write_text(grid)
    return str(path)


@pytest.fixture(scope='module')
def fixture_timeline(tmp_path_factory):
    return checks.load_timeline(FIXTURE, fixture_grid(tmp_path_factory.mktemp('grid') / 'grid.json'))


def test_declared_cuts_come_from_the_engine(fixture_timeline):
    # 4: card rise; 6: play entry; 8: chain start; 12: chapter (card fall); 16: rise; 18.5: hold; 20: end (fall)
    assert fixture_timeline['resolved']['cuts'] == [6, 8]


def test_phone_moments_come_from_the_engine(fixture_timeline):
    assert fixture_timeline['resolved']['phone'] == {'moments': [1.9, 3.9, 7.1, 11.1, 15.1, 19.1, 23.1], 'short': []}


def test_a_cut_passes_on_its_beat_or_with_no_change_near_it():
    # beat 10 = 5.0 s = frame 150
    assert checks.cut_failures([10], [frame(150)], BEAT, FPS) == []
    assert checks.cut_failures([10], [frame(151)], BEAT, FPS) == []
    assert checks.cut_failures([10], [], BEAT, FPS) == []
    assert checks.cut_failures([10], [frame(150), frame(152)], BEAT, FPS) == []


def test_a_cut_fails_when_its_change_lands_2_or_3_frames_off():
    assert checks.cut_failures([10, 11], [frame(152), frame(162)], BEAT, FPS) == [(10, [frame(152)]), (11, [frame(162)])]


def test_a_change_more_than_3_frames_from_any_cut_is_listed_not_failed():
    hard = [frame(150), frame(154), frame(300)]
    assert checks.cut_failures([10], hard, BEAT, FPS) == []
    assert checks.undeclared([10], hard, BEAT, FPS) == [frame(154), frame(300)]


def test_holds_pass_only_when_a_listed_hold_covers_them_to_half_a_beat():
    listed = [[33.8, 43, 'the Mail switch flips off and back on'], [130.6, 140.1, 'the payoff']]
    detected = [(33.83, 42.99), (130.2, 140.5), (130.0, 140.1), (60.0, 70.0)]
    assert checks.uncovered_holds(detected, listed) == [(130.0, 140.1), (60.0, 70.0)]
    assert checks.uncovered_holds(detected, []) == detected


def held_film(tmp_path, holds):
    """A 12 s film on the fixture grid whose picture freezes from 3 s to 9 s (beats 6 to 18)."""
    film = tmp_path / 'film'
    (film / 'kit').mkdir(parents=True)
    fixture_grid(film / 'kit' / 'grid.json')
    source = open(FIXTURE).read().replace("formats: ['16:9', '1:1'],", f"formats: ['16:9', '1:1'], holds: {holds},")
    (film / 'timeline.mjs').write_text(source)
    video = str(tmp_path / 'held.mp4')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-filter_complex',
                    'testsrc2=s=480x270:r=30:d=3,tpad=stop_mode=clone:stop_duration=6[a];testsrc2=s=480x270:r=30:d=3[b];'
                    '[a][b]concat=n=2:v=1:a=0,format=yuv420p[v];sine=f=220:d=12,loudnorm=I=-14[s]',
                    '-map', '[v]', '-map', '[s]', '-c:v', 'libx264', '-qp', '0', '-c:a', 'aac', video], check=True)
    return str(film), video


@pytest.mark.parametrize('holds,listed', [([], False), ([[6, 18, 'the picture holds on purpose']], True)])
def test_a_long_hold_fails_unless_holds_lists_it(tmp_path, holds, listed):
    film, video = held_film(tmp_path, holds)
    r = subprocess.run([PY, 'checks.py', film, '--video', video], capture_output=True, text=True, cwd=STUDIO)
    lines = r.stdout.splitlines()
    # the frozen picture is the frame at 2.967 s, so the still run is frames 89 to 269
    assert 'holds over 2 bars (beats): [(5.93, 17.93)]' in lines
    missing = "  hold from beat 5.93 to 17.93 is not in the timeline's holds: add it with its reason, or give the picture something to do"
    assert (missing in lines) is not listed
    assert ('hold(s) not in holds' in lines[-1]) is not listed


def end_card_film(tmp_path, line_at):
    """A 12 s film (beats 0 to 24): a hook, then an end card from beat 4 whose line rises from
    line_at. Its picture freezes at 3 s (beat 6) and holds to the end."""
    film = tmp_path / 'film'
    (film / 'kit').mkdir(parents=True)
    fixture_grid(film / 'kit' / 'grid.json')
    (film / 'timeline.mjs').write_text(f"""export default {{ takes: {{}}, formats: ['16:9'], shots: [
  {{ type: 'hook', at: 0, lines: [{{ text: 'Your tools live *everywhere.*', out: 4 }}] }},
  {{ type: 'end', at: 4, line: {{ text: 'Ready *now.*', at: {line_at} }} }},
] }};""")
    video = str(tmp_path / 'end.mp4')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-filter_complex',
                    'testsrc2=s=480x270:r=30:d=3,tpad=stop_mode=clone:stop_duration=9,format=yuv420p[v];sine=f=220:d=12,loudnorm=I=-14[s]',
                    '-map', '[v]', '-map', '[s]', '-c:v', 'libx264', '-qp', '0', '-c:a', 'aac', video], check=True)
    return str(film), video


@pytest.mark.parametrize('line_at,passes', [(5.5, True), (12, False)])
def test_the_end_card_holds_by_design_from_its_line_but_not_before(tmp_path, line_at, passes):
    film, video = end_card_film(tmp_path, line_at)
    r = subprocess.run([PY, 'checks.py', film, '--video', video], capture_output=True, text=True, cwd=STUDIO)
    lines = r.stdout.splitlines()
    assert 'holds over 2 bars (beats): [(5.93, 23.93)]' in lines
    assert lines[-1] == ('checks passed' if passes else 'checks failed: 1 hold(s) not in holds'), r.stdout + r.stderr
