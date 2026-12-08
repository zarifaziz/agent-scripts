import os, subprocess, sys
import pytest

STUDIO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, STUDIO)


def node(*args, check=True):
    r = subprocess.run(['node', *args], capture_output=True, text=True, cwd=STUDIO)
    if check and r.returncode != 0:
        raise AssertionError(f'node {" ".join(args)} failed:\n{r.stdout}{r.stderr}')
    return r


@pytest.fixture(scope='session')
def fixture_film(tmp_path_factory):
    film = str(tmp_path_factory.mktemp('fixture') / 'film')
    node('test/fixture.mjs', film)
    return film
