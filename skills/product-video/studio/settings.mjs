// The Claude Code allow rules the studio needs, so a film run does not stop for permission at every
// command, read and edit. setup.sh uses this to add them and to check them.
//
//   node settings.mjs add   <settings.json> <skill dir>     add any rule that is missing; print each
//   node settings.mjs check <settings.json> <skill dir>     print each missing rule; exit 1 if any
//   node settings.mjs folder                                 exit 1 with the reason if ~/walkthroughs is not a plain folder
//
// <skill dir> is the path SKILL.md's commands use (${CLAUDE_SKILL_DIR}, the ~/.claude/skills link). The
// skill folder is read through that link and at its real path, so both get a Read rule; it is never an
// additional working directory, where edits could be accepted without asking. ~/walkthroughs is read and
// edited freely; a folder WALKTHROUGHS names instead gets no rule.
import { constants, existsSync, lstatSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { chmod, copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const NODE_SCRIPTS = ['render', 'record', 'validate', 'import', 'voice'];
const PY_SCRIPTS = ['checks', 'compare', 'regions', 'analyze', 'build_music'];

// A path in a user-settings Read rule: ~/ for one under home, // for any other absolute path (a single
// leading / would mean a path under ~/.claude/).
function rulePath(path, home) {
  return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : `/${path}`;
}

const skillPaths = (skillDir) => [...new Set([skillDir, realpathSync(skillDir)])];

// The film rules cover ~/walkthroughs and nothing else. A path-based guard over a folder the user names
// cannot see every other name a Mac gives the same folder, so WALKTHROUGHS never makes a rule. A link at
// ~/walkthroughs would carry the rules wherever it points, so it must be a plain folder.
export function folderProblem(home) {
  const path = join(home, 'walkthroughs');
  const st = lstatSync(path, { throwIfNoEntry: false });
  if (!st || st.isDirectory()) return null;
  const kind = st.isSymbolicLink() ? 'a link' : st.isFile() ? 'a file' : 'not a folder';
  return `${path} is ${kind}: the film rules cover ~/walkthroughs only, so it must be a plain folder. Move it aside, then run setup again`;
}

// What setup says when WALKTHROUGHS moves the films away from ~/walkthroughs, or null.
export function elsewhere(home) {
  const dir = process.env.WALKTHROUGHS;
  if (!dir || resolve(dir) === join(home, 'walkthroughs')) return null;
  return `WALKTHROUGHS puts films and tracks in ${resolve(dir)}: no rule covers it, so Claude asks before writing there`;
}

export function rules(skillDir, home = homedir()) {
  const studio = join(skillDir, 'studio');
  return {
    allow: [
      ...NODE_SCRIPTS.map((s) => `Bash(node ${studio}/${s}.mjs:*)`),
      ...PY_SCRIPTS.map((s) => `Bash(${studio}/.venv/bin/python ${studio}/${s}.py:*)`),
      `Bash(${studio}/setup.sh:*)`,
      'Bash(ffmpeg:*)',
      'Bash(ffprobe:*)',
      'Edit(~/walkthroughs/**)',
      'Read(~/walkthroughs/**)',
      ...skillPaths(skillDir).map((p) => `Read(${rulePath(p, home)}/**)`),
    ],
    additionalDirectories: [join(home, 'walkthroughs')],
  };
}

async function load(file) {
  if (!existsSync(file)) return {};
  const text = await readFile(file, 'utf8');
  try { return JSON.parse(text); } catch { throw new Error(`${file} is not valid JSON: fix it by hand before running setup`); }
}

// The skill folder as an additional directory, which an earlier setup added (always as an absolute path):
// Read rules replace it.
export function stale(settings, skillDir) {
  const paths = skillPaths(skillDir);
  return (settings.permissions?.additionalDirectories ?? []).filter((d) => typeof d === 'string' && isAbsolute(d) && paths.includes(resolve(d)));
}

export function missing(settings, wanted) {
  const p = settings.permissions ?? {};
  return {
    allow: wanted.allow.filter((r) => !(p.allow ?? []).includes(r)),
    additionalDirectories: wanted.additionalDirectories.filter((d) => !(p.additionalDirectories ?? []).includes(d)),
  };
}

// A copy of the old bytes beside the file, never over an earlier copy.
async function backUp(target) {
  const base = `${target}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  for (let n = 0; ; n++) {
    const backup = n ? `${base}-${n}` : base;
    try { await copyFile(target, backup, constants.COPYFILE_EXCL); return backup; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
}

// Adds what is missing and drops the skill folder from additionalDirectories. A settings file that is a
// link is written through to its target, so it stays the managed file; it keeps its mode (it can hold
// secrets); and the old bytes are copied to <file>.bak-<time> first. A dangling link, a read-only file or
// a ~/walkthroughs that is not a plain folder is refused before anything is written; a missing
// ~/walkthroughs is made. Returns { allow, additionalDirectories, removed, backup }.
export async function add(file, skillDir, home = homedir()) {
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() && !existsSync(file)) {
    throw new Error(`${file} links to ${readlinkSync(file)}, which does not exist: fix the link, then run setup`);
  }
  const problem = folderProblem(home);
  if (problem) throw new Error(problem);
  await mkdir(join(home, 'walkthroughs'), { recursive: true });
  const settings = await load(file);
  const gap = missing(settings, rules(skillDir, home));
  const removed = stale(settings, skillDir);
  if (!gap.allow.length && !gap.additionalDirectories.length && !removed.length) return { ...gap, removed, backup: null };
  const target = existsSync(file) ? realpathSync(file) : resolve(file);
  const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o600;
  if (!(mode & 0o200)) throw new Error(`${file} is read-only: make it writable (chmod u+w) and run setup again, or add the rules by hand`);
  const p = (settings.permissions ??= {});
  p.allow = [...(p.allow ?? []), ...gap.allow];
  p.additionalDirectories = [...(p.additionalDirectories ?? []).filter((d) => !removed.includes(d)), ...gap.additionalDirectories];
  await mkdir(dirname(target), { recursive: true });
  const backup = existsSync(target) ? await backUp(target) : null;
  await writeFile(`${target}.tmp`, `${JSON.stringify(settings, null, 2)}\n`, { mode });
  await chmod(`${target}.tmp`, mode);
  await rename(`${target}.tmp`, target);
  return { ...gap, removed, backup };
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'folder' && !args.length) {
    const problem = folderProblem(homedir());
    if (problem) throw new Error(problem);
    return;
  }
  const [file, skill] = args;
  if (!['add', 'check'].includes(command) || !file || !skill) throw new Error('usage: node settings.mjs add|check <settings.json> <skill dir>, or folder');
  const skillDir = resolve(skill);
  if (command === 'add') {
    const gap = await add(file, skillDir);
    if (gap.backup) console.log(`saved the old settings to ${gap.backup}`);
    for (const r of gap.allow) console.log(`added allow rule ${r}`);
    for (const d of gap.additionalDirectories) console.log(`added additional directory ${d}`);
    for (const d of gap.removed) console.log(`removed additional directory ${d}: the skill folder has Read rules instead`);
    const note = elsewhere(homedir());
    if (note) console.log(note);
    return;
  }
  const problem = folderProblem(homedir());
  if (problem) { console.log(problem); process.exitCode = 1; }
  const settings = await load(file);
  const gap = missing(settings, rules(skillDir));
  const old = stale(settings, skillDir);
  for (const r of gap.allow) console.log(`missing allow rule ${r}`);
  for (const d of gap.additionalDirectories) console.log(`missing additional directory ${d}`);
  for (const d of old) console.log(`additional directory ${d} should go: the skill folder has Read rules instead`);
  if (gap.allow.length || gap.additionalDirectories.length || old.length) process.exitCode = 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
