import json, os, subprocess

import regions
from conftest import node

PY = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), '.venv', 'bin', 'python')


def synthetic_take(tmp_path):
    """A 4 s, 10 fps take at 800x600: a 200x120 panel appears at 2 s, and a 16x16 'cursor'
    moves the whole time."""
    take = tmp_path / 'rec' / 'demo'
    take.mkdir(parents=True)
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=800x600:r=10:d=4',
                    '-f', 'lavfi', '-i', 'color=c=black:s=16x16:r=10:d=4', '-filter_complex',
                    "[0]drawbox=x=400:y=300:w=200:h=120:color=0x3366cc:t=fill:enable='gte(t,2)'[bg];"
                    "[bg][1]overlay=x='40+t*60':y=80",
                    '-q:v', '2', str(take / 'f_%06d.jpg')], check=True)
    files = sorted(f for f in os.listdir(take) if f.endswith('.jpg'))
    frames = [{'file': f, 't': round(i / 10, 4)} for i, f in enumerate(files)]
    (take / 'frames.json').write_text(json.dumps({'count': len(frames), 'duration': frames[-1]['t'], 'viewport': {'width': 800, 'height': 600}, 'frames': frames}))
    (take / 'events.json').write_text(json.dumps({'scene': 'demo', 'events': [], 'marks': {'kept': {'t': 0, 'x': 1, 'y': 2, 'w': 3, 'h': 4}}}))
    return take


def test_a_packed_take_marks_the_same_region_from_its_video(tmp_path):
    take = synthetic_take(tmp_path)
    assert node('record.mjs', str(tmp_path), 'pack', 'demo').stdout == 'rec/demo: packed 40 frames into frames.mp4\n'
    assert sorted(os.listdir(take)) == ['events.json', 'frames.json', 'frames.mp4']
    assert regions.regions(str(take), [2.0, 0.8]) == {
        'moment-1': {'t': 2.0, 'x': 400, 'y': 300, 'w': 200, 'h': 120},
        'moment-2': None,
    }


def test_a_packed_take_reads_frame_i_of_its_video_not_the_frame_at_t(tmp_path):
    """Frame times are uneven: the panel frame sits at video frame 1 but at 3.0 s."""
    take = tmp_path / 'rec' / 'uneven'
    take.mkdir(parents=True)
    for n, panel in ((1, False), (2, True)):
        box = ',drawbox=x=400:y=300:w=200:h=120:color=0x3366cc:t=fill' if panel else ''
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=800x600:d=0.1', '-vf', f'format=yuv420p{box}',
                        '-frames:v', '1', '-q:v', '2', str(take / f'f_00000{n}.jpg')], check=True)
    frames = [{'file': 'f_000001.jpg', 't': 0}, {'file': 'f_000002.jpg', 't': 3.0}, {'file': 'f_000002.jpg', 't': 9.0}]
    (take / 'frames.json').write_text(json.dumps({'count': 3, 'duration': 9.0, 'viewport': {'width': 800, 'height': 600}, 'frames': frames}))
    node('record.mjs', str(tmp_path), 'pack', 'uneven')
    assert [f['i'] for f in json.loads((take / 'frames.json').read_text())['frames']] == [0, 1, 1]
    assert regions.regions(str(take), [2.0, 0.6]) == {
        'moment-1': {'t': 2.0, 'x': 400, 'y': 300, 'w': 200, 'h': 120},
        'moment-2': None,
    }


def test_marks_the_region_that_changed_and_ignores_the_cursor(tmp_path):
    take = synthetic_take(tmp_path)
    # 2.0: the panel appears. 0.8 (0.3 s against 1.8 s): only the cursor moves.
    assert regions.regions(str(take), [2.0, 0.8]) == {
        'moment-1': {'t': 2.0, 'x': 400, 'y': 300, 'w': 200, 'h': 120},
        'moment-2': None,
    }
    marks = json.loads((take / 'events.json').read_text())['marks']
    assert marks == {'kept': {'t': 0, 'x': 1, 'y': 2, 'w': 3, 'h': 4}, 'moment-1': {'t': 2.0, 'x': 400, 'y': 300, 'w': 200, 'h': 120}}


def test_the_command_prints_each_mark(tmp_path):
    take = synthetic_take(tmp_path)
    r = subprocess.run([PY, os.path.join(os.path.dirname(regions.__file__), 'regions.py'), str(take), '--moments', '2.0,0.8'],
                       capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert r.stdout == ('moment-1: x 400 y 300 w 200 h 120 (at 2.0 s)\n'
                        'moment-2: nothing larger than the cursor changed around 0.80 s\n')
    bad = subprocess.run([PY, os.path.join(os.path.dirname(regions.__file__), 'regions.py'), str(take), '--moments', 'soon'],
                         capture_output=True, text=True)
    assert (bad.returncode, bad.stderr) == (1, '--moments takes seconds like 4.2,9.8+3; "soon" is not that\n')


def test_a_change_that_finishes_later_is_found_with_a_wider_window_for_that_moment_only(tmp_path):
    take = synthetic_take(tmp_path)
    run = lambda moments: subprocess.run([PY, os.path.join(os.path.dirname(regions.__file__), 'regions.py'), str(take), '--moments', moments],
                                         capture_output=True, text=True).stdout
    assert run('2.0,0.8') == 'moment-1: x 400 y 300 w 200 h 120 (at 2.0 s)\nmoment-2: nothing larger than the cursor changed around 0.80 s\n'
    assert run('2.0,0.8+1.5') == 'moment-1: x 400 y 300 w 200 h 120 (at 2.0 s)\nmoment-2: x 400 y 300 w 200 h 120 (at 0.8 s)\n'


def test_size_is_measured_in_pixels_not_grid_cells():
    import numpy as np
    a = np.zeros((200, 300), np.int16)
    for size, offset, kept in ((26, 1, False), (29, 3, False), (30, 1, True)):
        b = a.copy()
        b[50 + offset:50 + offset + size, 70 + offset:70 + offset + size] = 255
        box = regions.changed_box(a, b)
        assert (box is not None) == kept, (size, offset, box)
        if kept:
            assert box == (70 + offset, 50 + offset, size, size)


def test_a_cursor_bigger_than_the_grid_step_is_still_ignored_and_the_box_is_exact(tmp_path):
    """A 28x28 cursor moving from x 41, and a panel at x 403, y 301: PNG frames, so pixels are exact."""
    take = tmp_path / 'rec' / 'big'
    take.mkdir(parents=True)
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=800x600:r=10:d=4',
                    '-f', 'lavfi', '-i', 'color=c=black:s=28x28:r=10:d=4', '-filter_complex',
                    "[0]drawbox=x=403:y=301:w=201:h=119:color=0x3366cc:t=fill:enable='gte(t,2)'[bg];"
                    "[bg][1]overlay=x='41+t*60':y=81",
                    str(take / 'f_%06d.png')], check=True)
    files = sorted(f for f in os.listdir(take) if f.endswith('.png'))
    frames = [{'file': f, 't': round(i / 10, 4)} for i, f in enumerate(files)]
    (take / 'frames.json').write_text(json.dumps({'count': len(frames), 'duration': frames[-1]['t'], 'viewport': {'width': 800, 'height': 600}, 'frames': frames}))
    assert regions.regions(str(take), [2.0]) == {'moment-1': {'t': 2.0, 'x': 403, 'y': 301, 'w': 201, 'h': 119}}
