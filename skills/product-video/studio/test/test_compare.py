import subprocess
import numpy as np
import pytest

import compare


def clip(path, extra='', frames=30, rate=30, sound=False):
    """A lossless 480x270 test pattern, optionally with a filter painted over it, or a tone."""
    vf = 'format=gray' + (f',{extra}' if extra else '')
    audio = ['-f', 'lavfi', '-i', 'sine=f=220:d=2', '-c:a', 'flac', '-shortest'] if sound else []
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', f'testsrc2=s=480x270:r={rate}:d=2', *audio, '-vf', vf,
                    '-frames:v', str(frames), '-c:v', 'ffv1', path], check=True)
    return path


@pytest.fixture(scope='module')
def clips(tmp_path_factory):
    d = tmp_path_factory.mktemp('compare')
    return {
        'a': clip(str(d / 'a.mkv')),
        'same': clip(str(d / 'same.mkv')),
        # a small patch on one frame, like a missing word: the frame barely moves, its tile drops
        'patched': clip(str(d / 'patched.mkv'), "drawbox=x=200:y=120:w=24:h=14:color=white:t=fill:enable='eq(n,10)'"),
        'short': clip(str(d / 'short.mkv'), frames=29),
        'sound': clip(str(d / 'sound.mkv'), sound=True),
        'a25': clip(str(d / 'a25.mkv'), rate=25),
        'patched25': clip(str(d / 'patched25.mkv'), "drawbox=x=200:y=120:w=24:h=14:color=white:t=fill:enable='eq(n,10)'", rate=25),
    }


def test_identical_renders_pass(clips, capsys):
    assert compare.compare(clips['a'], clips['same']) == []
    assert capsys.readouterr().out == (
        'frames: 30 and 30\n'
        'frame SSIM: min 1.00000 at frame 0 (0.00 s), mean 1.00000 (bar 0.995)\n'
        'tile SSIM: min 1.00000 at frame 0, tile row 0 col 0 (60x33 tiles, bar 0.96)\n')


def test_a_patch_on_one_frame_fails_its_tile(clips):
    # the frame as a whole still clears 0.995: only the tile bar catches a missing word
    assert compare.compare(clips['a'], clips['patched']) == ['frame 10 tile row 3 col 3 scores 0.93130, under 0.96']


def test_frame_counts_must_match(clips):
    assert compare.compare(clips['a'], clips['short']) == ['frame counts differ: 30 and 29']


def test_tiles_split_the_ssim_map_into_an_8x8_grid():
    a = np.full((1080, 1920), 128.0)
    b = a.copy()
    b[135 * 5 + 40:135 * 5 + 80, 240 * 2 + 60:240 * 2 + 160] = 0
    frame, tiles = compare.scores(a, b)
    assert tiles.shape == (8, 8)
    assert np.unravel_index(tiles.argmin(), tiles.shape) == (5, 2)
    assert (tiles == 1).sum() == 63
    assert frame > 0.99


def test_only_one_file_with_sound_fails(clips):
    assert compare.compare(clips['a'], clips['sound']) == [f"only {clips['sound']} has sound"]


def test_times_use_the_file_frame_rate(clips, capsys):
    compare.compare(clips['a25'], clips['patched25'])
    assert '(0.40 s)' in capsys.readouterr().out.splitlines()[1]


def test_frame_rates_must_match(clips):
    assert compare.compare(clips['a'], clips['a25']) == ['frame rates differ: 30 and 25']
