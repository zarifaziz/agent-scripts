// Temporary folders for a test file, all under one pv-test- prefix, removed when the file's tests
// end, so a run leaves nothing in the system's temporary folder.
import { mkdtemp, rm } from 'node:fs/promises';
import { after } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const made = [];

export async function scratch(prefix, parent = tmpdir()) {
  const dir = await mkdtemp(join(parent, `pv-test-${prefix}`));
  made.push(dir);
  return dir;
}

after(() => Promise.all(made.map((d) => rm(d, { recursive: true, force: true }))));
