// setup.sh and its allow rules, always against a temporary settings file and a temporary
// ~/walkthroughs: never the real ~/.claude/settings.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, symlink, realpath, cp, readdir, lstat, stat, chmod, rename } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rules, add } from '../settings.mjs';
import { browsersPath } from './browsers.mjs';
import { scratch } from './scratch.mjs';

const STUDIO = dirname(dirname(fileURLToPath(import.meta.url)));
const SKILL = dirname(STUDIO);
const TRACK_IDS = JSON.parse(await readFile(join(STUDIO, 'tracks.json'), 'utf8')).tracks.map((t) => t.id);

const BROWSERS = browsersPath();
// Children get it from run() only, as on a machine whose Chromium is in Playwright's own cache.
delete process.env.PLAYWRIGHT_BROWSERS_PATH;

function run(cmd, args, env = {}) {
  const child = spawn(cmd, args, { env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: BROWSERS, ...env } });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  return new Promise((ok) => child.on('exit', (status) => ok({ status, stdout, stderr })));
}

// The skill folder reached through a link, as ~/.claude/skills/product-video is.
async function linkedSkill() {
  const dir = await scratch('skills-');
  await symlink(SKILL, join(dir, 'product-video'));
  return join(dir, 'product-video');
}

test('the rules: one per studio script at the exact skill path, ffmpeg, ~/walkthroughs, and reads of both skill paths', async () => {
  const skill = await linkedSkill();
  const s = `${skill}/studio`;
  assert.deepEqual(rules(skill, '/Users/devin'), {
    allow: [
      `Bash(node ${s}/render.mjs:*)`, `Bash(node ${s}/record.mjs:*)`, `Bash(node ${s}/validate.mjs:*)`,
      `Bash(node ${s}/import.mjs:*)`, `Bash(node ${s}/voice.mjs:*)`,
      `Bash(${s}/.venv/bin/python ${s}/checks.py:*)`, `Bash(${s}/.venv/bin/python ${s}/compare.py:*)`,
      `Bash(${s}/.venv/bin/python ${s}/regions.py:*)`, `Bash(${s}/.venv/bin/python ${s}/analyze.py:*)`,
      `Bash(${s}/.venv/bin/python ${s}/build_music.py:*)`,
      `Bash(${s}/setup.sh:*)`, 'Bash(ffmpeg:*)', 'Bash(ffprobe:*)', 'Edit(~/walkthroughs/**)', 'Read(~/walkthroughs/**)',
      `Read(/${skill}/**)`, `Read(/${await realpath(SKILL)}/**)`,
    ],
    additionalDirectories: ['/Users/devin/walkthroughs'],
  });
});

test('a skill under home is read through ~/', async () => {
  const skill = await realpath(SKILL);
  assert.equal(rules(skill, dirname(dirname(skill))).allow.at(-1), 'Read(~/skills/product-video/**)');
});

// The same path with its case swapped, which a Mac volume takes as the same folder.
const swapCase = (p) => p.replace(/[a-z]/gi, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));

test('WALKTHROUGHS never makes a rule, whatever it names', async (t) => {
  const skill = await linkedSkill();
  const real = await realpath(SKILL);
  const home = await scratch('home-');
  const saved = process.env.WALKTHROUGHS;
  t.after(() => { if (saved === undefined) delete process.env.WALKTHROUGHS; else process.env.WALKTHROUGHS = saved; });
  delete process.env.WALKTHROUGHS;
  const plain = rules(skill, home);
  for (const w of [`/System/Volumes/Data${await realpath(home)}`, join(home, 'cfgſ'), swapCase(home), home, join(home, '.claude'),
    join(real, 'studio'), '/Volumes/films', join(home, 'walkthroughs'), 'films', '~/films', '']) {
    process.env.WALKTHROUGHS = w;
    assert.deepEqual(rules(skill, home), plain, w);
  }
});

test('adding rules keeps every other setting, adds each missing rule once, makes ~/walkthroughs, backs up the old file and says so', async () => {
  const dir = await scratch('settings-');
  const file = join(dir, 'settings.json');
  const skill = await linkedSkill();
  const before = JSON.stringify({ model: 'opus', permissions: { allow: ['Bash(git status)', 'Bash(ffmpeg:*)'], deny: ['Read(.env)'] } });
  await writeFile(file, before);
  const first = await run('node', [join(STUDIO, 'settings.mjs'), 'add', file, skill], { HOME: dir });
  const wanted = rules(skill, dir);
  const lines = first.stdout.trim().split('\n');
  assert.match(lines[0], /^saved the old settings to .*settings\.json\.bak-\d{4}-\d\d-\d\dT[\d-]+Z$/);
  assert.deepEqual(lines.slice(1), [
    ...wanted.allow.filter((r) => r !== 'Bash(ffmpeg:*)').map((r) => `added allow rule ${r}`),
    ...wanted.additionalDirectories.map((d) => `added additional directory ${d}`),
  ]);
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(saved, {
    model: 'opus',
    permissions: {
      allow: ['Bash(git status)', 'Bash(ffmpeg:*)', ...wanted.allow.filter((r) => r !== 'Bash(ffmpeg:*)')],
      deny: ['Read(.env)'],
      additionalDirectories: wanted.additionalDirectories,
    },
  });
  assert.equal(await readFile(lines[0].replace('saved the old settings to ', ''), 'utf8'), before);
  assert.equal((await lstat(join(dir, 'walkthroughs'))).isDirectory(), true);
  const again = await run('node', [join(STUDIO, 'settings.mjs'), 'add', file, skill], { HOME: dir });
  assert.equal(again.stdout, '');
  assert.equal((await readdir(dir)).filter((f) => f.includes('.bak-')).length, 1, 'no backup when nothing was added');
  const check = await run('node', [join(STUDIO, 'settings.mjs'), 'check', file, skill], { HOME: dir });
  assert.deepEqual([check.status, check.stdout], [0, '']);
});

test('films kept elsewhere through WALKTHROUGHS get no rule, and setup says Claude will ask there', async () => {
  const dir = await scratch('settings-else-');
  const file = join(dir, 'settings.json');
  const skill = await linkedSkill();
  const r = await run('node', [join(STUDIO, 'settings.mjs'), 'add', file, skill], { HOME: dir, WALKTHROUGHS: '/Volumes/films/' });
  assert.equal(r.stdout.trim().split('\n').at(-1), 'WALKTHROUGHS puts films and tracks in /Volumes/films: no rule covers it, so Claude asks before writing there');
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).permissions, rules(skill, dir));
  const same = await run('node', [join(STUDIO, 'settings.mjs'), 'add', join(dir, 'other.json'), skill], { HOME: dir, WALKTHROUGHS: join(dir, 'walkthroughs') });
  assert.equal(same.stdout.includes('WALKTHROUGHS'), false);
});

test('a ~/walkthroughs that is a link or a file is refused, and nothing is written', async () => {
  const skill = await linkedSkill();
  const real = await realpath(SKILL);
  for (const [kind, make] of [
    ['a link', (dir) => symlink(dir, join(dir, 'walkthroughs'))],
    ['a link', (dir) => symlink(join(real, 'studio'), join(dir, 'walkthroughs'))],
    ['a link', (dir) => symlink(join(dir, 'not-yet'), join(dir, 'walkthroughs'))],
    ['a file', (dir) => writeFile(join(dir, 'walkthroughs'), '')],
  ]) {
    const dir = await scratch('settings-films-');
    const file = join(dir, 'settings.json');
    await writeFile(file, '{"model": "opus"}');
    await make(dir);
    const message = `${join(dir, 'walkthroughs')} is ${kind}: the film rules cover ~/walkthroughs only, so it must be a plain folder. Move it aside, then run setup again`;
    await assert.rejects(add(file, skill, dir), { message });
    assert.equal(await readFile(file, 'utf8'), '{"model": "opus"}');
    assert.deepEqual((await readdir(dir)).sort(), ['settings.json', 'walkthroughs']);
    const folder = await run('node', [join(STUDIO, 'settings.mjs'), 'folder'], { HOME: dir });
    assert.deepEqual([folder.status, folder.stderr], [1, `${message}\n`]);
    const check = await run('node', [join(STUDIO, 'settings.mjs'), 'check', file, skill], { HOME: dir });
    assert.deepEqual([check.status, check.stdout.split('\n')[0]], [1, message]);
  }
});

test('a settings file that is a link stays a link: its target is updated, its mode kept', async () => {
  const dir = await scratch('settings-link-');
  const target = join(dir, 'dotfiles', 'claude-settings.json');
  await mkdir(dirname(target));
  await writeFile(target, '{"env": {"SECRET": "x"}}');
  await chmod(target, 0o600);
  const link = join(dir, 'settings.json');
  await symlink(target, link);
  const result = await add(link, await linkedSkill(), dir);
  assert.equal((await lstat(link)).isSymbolicLink(), true);
  assert.equal(JSON.parse(await readFile(target, 'utf8')).env.SECRET, 'x');
  assert.ok(JSON.parse(await readFile(target, 'utf8')).permissions.allow.length > 10);
  assert.equal((await stat(target)).mode & 0o777, 0o600);
  assert.equal(dirname(result.backup), await realpath(dirname(target)));
  assert.equal(await readFile(result.backup, 'utf8'), '{"env": {"SECRET": "x"}}');
});

test('a new settings file is only readable by its owner', async () => {
  const dir = await scratch('settings-new-');
  const file = join(dir, '.claude', 'settings.json');
  const result = await add(file, await linkedSkill(), dir);
  assert.equal(result.backup, null);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
});

test('a settings file that is not JSON is left alone', async () => {
  const dir = await scratch('settings-bad-');
  const file = join(dir, 'settings.json');
  await writeFile(file, '{ "model": ');
  await assert.rejects(add(file, SKILL, dir), { message: `${file} is not valid JSON: fix it by hand before running setup` });
  assert.equal(await readFile(file, 'utf8'), '{ "model": ');
});

test('a settings link to nothing is refused, and nothing is written', async () => {
  const dir = await scratch('settings-dangling-');
  const link = join(dir, 'settings.json');
  await symlink(join(dir, 'dotfiles', 'settings.json'), link);
  await assert.rejects(add(link, await linkedSkill(), dir),
    { message: `${link} links to ${join(dir, 'dotfiles', 'settings.json')}, which does not exist: fix the link, then run setup` });
  assert.equal((await lstat(link)).isSymbolicLink(), true);
  assert.deepEqual(await readdir(dir), ['settings.json']);
});

test('setup checks ~/walkthroughs before it downloads or installs anything', async () => {
  const dir = await home();
  const skill = await copiedSkill(dir);
  await rename(join(dir, 'walkthroughs'), join(dir, 'films'));
  await symlink(join(dir, 'films'), join(dir, 'walkthroughs'));
  await mkdir(join(dir, 'bin'));
  // stands in for npm: if setup gets this far, it leaves a mark and stops
  await writeFile(join(dir, 'bin', 'npm'), `#!/bin/sh\ntouch ${join(dir, 'npm-ran')}\nexit 1\n`, { mode: 0o755 });
  const r = await run(join(skill, 'studio', 'setup.sh'), ['--skill-dir', skill, '--settings', join(dir, 'settings.json')],
    { HOME: dir, PATH: `${join(dir, 'bin')}:${process.env.PATH}` });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, `${join(dir, 'walkthroughs')} is a link: the film rules cover ~/walkthroughs only, so it must be a plain folder. Move it aside, then run setup again\n`);
  assert.deepEqual((await readdir(dir)).sort(), ['bin', 'films', 'skill', 'walkthroughs']);
});

test('backups never overwrite one another, even within the same millisecond', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-21T01:02:03.004Z') });
  const dir = await scratch('settings-bak-');
  const file = join(dir, 'settings.json');
  const skill = await linkedSkill();
  await writeFile(file, '{"model": "one"}');
  const first = await add(file, skill, dir);
  await writeFile(file, '{"model": "two"}');
  const second = await add(file, skill, dir);
  const base = join(await realpath(dir), 'settings.json.bak-2026-10-21T01-02-03-004Z');
  assert.deepEqual([first.backup, second.backup], [base, `${base}-1`]);
  assert.deepEqual([await readFile(first.backup, 'utf8'), await readFile(second.backup, 'utf8')], ['{"model": "one"}', '{"model": "two"}']);
});

test('a read-only settings file is refused, not rewritten', async () => {
  const dir = await scratch('settings-ro-');
  const file = join(dir, 'settings.json');
  await writeFile(file, '{"model": "opus"}');
  await chmod(file, 0o400);
  await assert.rejects(add(file, await linkedSkill(), dir),
    { message: `${file} is read-only: make it writable (chmod u+w) and run setup again, or add the rules by hand` });
  assert.equal(await readFile(file, 'utf8'), '{"model": "opus"}');
  assert.equal((await readdir(dir)).some((f) => f.includes('.bak-')), false);
});

test('the skill folder an earlier setup added as an additional directory is swapped for its Read rules', async () => {
  const dir = await scratch('settings-old-');
  const file = join(dir, 'settings.json');
  const skill = await linkedSkill();
  const real = await realpath(SKILL);
  const films = join(dir, 'walkthroughs');
  await mkdir(films);
  const env = { HOME: dir };
  await writeFile(file, JSON.stringify({ permissions: { allow: rules(skill, dir).allow, additionalDirectories: [skill, `${real}/`, '/Volumes/other', '.', 'studio/..', films] } }));
  // run from the skill's real folder, where the relative entries would resolve to it
  const check = await run('/bin/sh', ['-c', `cd ${real} && node studio/settings.mjs check ${file} ${skill}`], env);
  assert.deepEqual([check.status, check.stdout], [1,
    `additional directory ${skill} should go: the skill folder has Read rules instead\n` +
    `additional directory ${real}/ should go: the skill folder has Read rules instead\n`]);
  const fix = await run('/bin/sh', ['-c', `cd ${real} && node studio/settings.mjs add ${file} ${skill}`], env);
  assert.deepEqual(fix.stdout.trim().split('\n').slice(1), [
    `removed additional directory ${skill}: the skill folder has Read rules instead`,
    `removed additional directory ${real}/: the skill folder has Read rules instead`,
  ]);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).permissions.additionalDirectories, ['/Volumes/other', '.', 'studio/..', films]);
  const again = await run('node', [join(STUDIO, 'settings.mjs'), 'check', file, skill], env);
  assert.deepEqual([again.status, again.stdout], [0, '']);
});

async function home() {
  const dir = await scratch('home-');
  await mkdir(join(dir, 'walkthroughs', '.tracks'), { recursive: true });
  return dir;
}

// A copy of the skill with its own short track list, sharing this studio's node_modules and venv but
// not its Chromium (setup.sh must find that through PLAYWRIGHT_BROWSERS_PATH). The track is a real
// two-second mp3 served from disk; its wav is converted.
async function copiedSkill(dir, { breakEngine = false } = {}) {
  const skill = join(dir, 'skill');
  await cp(SKILL, skill, { recursive: true, filter: (src) => !/\/(node_modules|\.venv|\.browsers|__pycache__|\.pytest_cache)$/.test(src) });
  for (const d of ['node_modules', '.venv']) await symlink(join(STUDIO, d), join(skill, 'studio', d));
  if (breakEngine) {
    const engine = join(skill, 'studio', 'engine.html');
    await writeFile(engine, (await readFile(engine, 'utf8')).replace('async function start() {', "async function start() {\n  throw new Error('broken on purpose');"));
  }
  const tracks = join(dir, 'walkthroughs', '.tracks');
  spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=220:d=2', join(tracks, 'tone.mp3')]);
  spawnSync('ffmpeg', ['-v', 'error', '-i', join(tracks, 'tone.mp3'), '-ar', '44100', '-ac', '2', join(tracks, 'tone.wav')]);
  const seconds = Number.parseFloat(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', join(tracks, 'tone.wav')], { encoding: 'utf8' }).stdout);
  const sha = createHash('sha256').update(await readFile(join(tracks, 'tone.mp3'))).digest('hex');
  await writeFile(join(skill, 'studio', 'tracks.json'), JSON.stringify({ tracks: [{ id: 'tone', url: 'http://127.0.0.1:9/tone.mp3', mp3_sha256: sha, duration: seconds }] }));
  return skill;
}

test('--check lists every missing track and rule, and is not ready', async () => {
  const dir = await home();
  const skill = await linkedSkill();
  const r = await run(join(STUDIO, 'setup.sh'), ['--skill-dir', skill, '--settings', join(dir, 'settings.json'), '--check'], { HOME: dir });
  assert.equal(r.status, 1);
  const lines = r.stdout.trim().split('\n');
  assert.deepEqual(lines.filter((l) => l.startsWith('track ')), TRACK_IDS.map((id) => `track ${id} is not downloaded: run setup.sh --skill-dir ${skill}`));
  assert.equal(lines.filter((l) => l.startsWith('missing allow rule ')).length, rules(skill, dir).allow.length);
  assert.equal(lines.at(-1), `not ready: ${TRACK_IDS.length + 1} problem(s) above`);
});

test('--check prints ready when tools, tracks and rules are in place and the fixture film renders', async () => {
  const dir = await home();
  const skill = await copiedSkill(dir);
  const settings = join(dir, 'settings.json');
  await run('node', [join(STUDIO, 'settings.mjs'), 'add', settings, skill], { HOME: dir });
  const r = await run(join(skill, 'studio', 'setup.sh'), ['--skill-dir', skill, '--settings', settings, '--check'], { HOME: dir });
  assert.equal(r.stdout, 'ready\n', r.stderr);
  assert.equal(r.status, 0);
});

test('--check names a track that is not the measured file, or is cut short', async () => {
  const dir = await home();
  const skill = await copiedSkill(dir);
  const tracks = join(dir, 'walkthroughs', '.tracks');
  const settings = join(dir, 'settings.json');
  await run('node', [join(STUDIO, 'settings.mjs'), 'add', settings, skill], { HOME: dir });
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', join(tracks, 'tone.mp3'), '-t', '1', '-ar', '44100', '-ac', '2', join(tracks, 'tone.wav')]);
  const short = await run(join(skill, 'studio', 'setup.sh'), ['--skill-dir', skill, '--settings', settings, '--check'], { HOME: dir });
  assert.match(short.stdout, /^track tone is cut short \(1\.00 s of 2(\.\d+)? s\): run setup\.sh --skill-dir /m);
  await writeFile(join(tracks, 'tone.mp3'), 'not the file');
  const wrong = await run(join(skill, 'studio', 'setup.sh'), ['--skill-dir', skill, '--settings', settings, '--check'], { HOME: dir });
  assert.match(wrong.stdout, /^track tone is not the file tracks\.json was measured on: run setup\.sh --skill-dir /m);
});

test('--check reads the settings in CLAUDE_CONFIG_DIR when no --settings is given', async () => {
  const dir = await home();
  const skill = await copiedSkill(dir);
  const config = join(dir, 'config');
  await run('node', [join(STUDIO, 'settings.mjs'), 'add', join(config, 'settings.json'), skill], { HOME: dir });
  const r = await run(join(skill, 'studio', 'setup.sh'), ['--skill-dir', skill, '--check'], { HOME: dir, CLAUDE_CONFIG_DIR: config });
  assert.equal(r.stdout, 'ready\n', r.stderr);
});

test('a CLAUDE_CONFIG_DIR that is not a full path is refused, since Claude Code does not expand ~ in it', async () => {
  const dir = await home();
  for (const config of ['~/config', 'config', '']) {
    const r = await run(join(STUDIO, 'setup.sh'), ['--skill-dir', SKILL, '--check'], { HOME: dir, CLAUDE_CONFIG_DIR: config });
    assert.deepEqual([r.status, r.stdout], [1, `CLAUDE_CONFIG_DIR must be a full path starting with /, not "${config}": Claude Code does not expand ~ in it\n`], config);
  }
  assert.deepEqual(await readdir(dir), ['walkthroughs']);
});

test('--check is not ready when the fixture film does not render, even with everything installed', async () => {
  const dir = await home();
  const skill = await copiedSkill(dir, { breakEngine: true });
  const settings = join(dir, 'settings.json');
  await run('node', [join(STUDIO, 'settings.mjs'), 'add', settings, skill], { HOME: dir });
  const r = await run(join(skill, 'studio', 'setup.sh'), ['--skill-dir', skill, '--settings', settings, '--check'], { HOME: dir });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^the fixture film did not render: .*broken on purpose/m);
  assert.equal(r.stdout.trim().split('\n').at(-1), 'not ready: 1 problem(s) above');
});

test('a missing tool is named with the command that installs it', async () => {
  const dir = await home();
  const bin = join(dir, 'bin');
  await mkdir(bin);
  await symlink(process.execPath, join(bin, 'node'));
  const r = await run('/bin/bash', [join(STUDIO, 'setup.sh'), '--skill-dir', SKILL, '--settings', join(dir, 'settings.json'), '--check'],
    { HOME: dir, PATH: `${bin}:/usr/bin:/bin` });
  assert.equal(r.status, 1);
  const lines = r.stdout.split('\n');
  assert.deepEqual(lines.slice(0, 3), [
    'Homebrew is missing: install it with /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"',
    'ffmpeg is missing: install it with brew install ffmpeg',
    'ffprobe is missing: install it with brew install ffmpeg',
  ]);
});

test('too little free disk is named with what the space is for', async () => {
  const dir = await home();
  await mkdir(join(dir, 'bin'));
  await writeFile(join(dir, 'bin', 'df'), '#!/bin/sh\necho "Filesystem 1024-blocks Used Available Capacity Mounted on"\necho "/dev/disk1 100000000 1 3145728 1% /"\n', { mode: 0o755 });
  const r = await run(join(STUDIO, 'setup.sh'), ['--skill-dir', SKILL, '--settings', join(dir, 'settings.json'), '--check'],
    { HOME: dir, PATH: `${join(dir, 'bin')}:${process.env.PATH}` });
  assert.equal(r.stdout.split('\n').find((l) => l.includes('GB free')),
    'only 3 GB free; setup and a first film need about 5 GB: under 1 GB for the tools and tracks, about 1 GB a minute for a take\'s frames until it is packed, about 0.5 GB a minute of film for decoded frames per format while it renders, and room to spare');
});

test('setup without a skill folder says how to call it', async () => {
  const r = await run(join(STUDIO, 'setup.sh'), ['--check']);
  assert.deepEqual([r.status, r.stdout], [1, 'usage: setup.sh --skill-dir <dir> [--settings <file>] [--check]  (<dir> must hold studio/)\n']);
});
