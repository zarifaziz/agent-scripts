// Records a scene of a web app as frames for the studio, and puts back every setting a take
// changes.
//
//   node record.mjs login <url>                              save a login for <url>'s host
//   node record.mjs <film> probe <scene> [--out <dir>]       run the steps unrecorded; write probe.txt, probe.png (out: probe)
//   node record.mjs <film> record <scene> [--out <dir>] [--replace]
//   node record.mjs <film> restore <scene> [--out <dir>]     put back what a killed take left changed
//   node record.mjs <film> pack <scene> [--out <dir>]        store an older take's JPEG frames as one video
//
// A scene is <film>/scenes/<scene>.scene.mjs: { url, scale?, before?, steps, restore? }.
// `before` runs on every arrival at the url, unrecorded: before the reads, before each restore
// entry and before the take. Use it to get to the page the take starts on (pick the workspace,
// open a document), never to change a setting, or the change is read as the value to restore. A take goes to
// <film>/<out>/<scene>/ (out is rec unless --out names another): frames.mp4, frames.json,
// events.json and restore.json. The screencast's JPEGs are packed into frames.mp4 once the
// settings are back (frames.mjs). A probe goes to <film>/<out>/<scene>/ with out probe.
// Logins live in ~/walkthroughs/auth/<host>.json (WALKTHROUGHS moves that folder).
//
// Before the first step, record reads every setting the scene's `restore` names into
// restore.json. It sets them back in a fresh browser, in a finally and on SIGINT/SIGTERM/SIGHUP, and
// marks the file restored once every setting reads back at its saved value; a setting that
// will not go back is named and the file stays unrestored. A SIGKILL runs no handler, so record
// first restores every <film>/*/*/restore.json not marked restored, for every scene.
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from './playwright.mjs';
import { packTake } from './frames.mjs';

const STUDIO = dirname(fileURLToPath(import.meta.url));
const VIEW = { width: 1600, height: 1000 };
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const authFile = (url) => join(process.env.WALKTHROUGHS || join(homedir(), 'walkthroughs'), 'auth', `${new URL(url).host}.json`);

// ---------- scene files ----------

const SCENE_FIELDS = ['url', 'scale', 'before', 'steps', 'restore'];
const STEP_FIELDS = ['say', 'do', 'check', 'mark', 'timeout'];
const fn = (x) => typeof x === 'function';

// Every problem with a scene file, in plain words.
export function validateScene(scene) {
  if (!scene || typeof scene !== 'object') return ['the scene file must "export default" an object with url and steps'];
  const errors = [];
  for (const k of Object.keys(scene)) if (!SCENE_FIELDS.includes(k)) errors.push(`unknown field "${k}" (a scene takes ${SCENE_FIELDS.join(', ')})`);
  if (typeof scene.url !== 'string' || !/^https?:\/\//.test(scene.url)) errors.push('url must be the http(s) address the take starts from');
  if (scene.scale !== undefined && !(Number.isInteger(scene.scale) && scene.scale >= 1 && scene.scale <= 4)) errors.push('scale must be a device scale from 1 to 4');
  if (scene.before !== undefined && !fn(scene.before)) errors.push('before must be a function that gets to the page the take starts on; it runs on every arrival, including the reads and the restore, so it must not change a setting');
  if (!Array.isArray(scene.steps) || !scene.steps.length) errors.push('steps must be a list with at least one step');
  else scene.steps.forEach((s, i) => {
    const what = `step ${i + 1}${s?.say ? ` ("${s.say}")` : ''}`;
    if (!s || typeof s !== 'object') return errors.push(`${what} must be an object`);
    for (const k of Object.keys(s)) if (!STEP_FIELDS.includes(k)) errors.push(`${what} has an unknown field "${k}" (a step takes ${STEP_FIELDS.join(', ')})`);
    if (!s.do && !s.check && !s.mark) errors.push(`${what} needs a do, a check or a mark`);
    if (s.say !== undefined && typeof s.say !== 'string') errors.push(`${what}: say must be text`);
    for (const k of ['do', 'check']) if (s[k] !== undefined && !fn(s[k])) errors.push(`${what}: ${k} must be a function`);
    // A locator is waited on by the step itself; an async function hands back a promise instead.
    const isAsync = (f) => f?.constructor?.name === 'AsyncFunction';
    if (isAsync(s.check)) errors.push(`${what}: check must return a locator, so it cannot be async (wait in do)`);
    if (s.mark !== undefined && (typeof s.mark !== 'object' || !Object.values(s.mark).every(fn))) errors.push(`${what}: mark must map each name to a function that returns a locator`);
    else if (Object.values(s.mark ?? {}).some(isAsync)) errors.push(`${what}: each mark must return a locator, so it cannot be async`);
    if (s.timeout !== undefined && !(typeof s.timeout === 'number' && s.timeout > 0)) errors.push(`${what}: timeout must be seconds above 0`);
  });
  if (scene.restore !== undefined) {
    if (!scene.restore || typeof scene.restore !== 'object') errors.push('restore must map each setting to { open, read, set }');
    else for (const [name, e] of Object.entries(scene.restore)) {
      if (!e || !fn(e.read) || !fn(e.set)) errors.push(`restore "${name}" needs read and set functions`);
      else if (e.open !== undefined && !fn(e.open)) errors.push(`restore "${name}": open must be a function`);
    }
  }
  return errors;
}

export async function loadScene(film, name) {
  const file = join(film, 'scenes', `${name}.scene.mjs`);
  if (!existsSync(file)) throw new Error(`there is no scene file scenes/${name}.scene.mjs in ${film}`);
  const scene = (await import(`${pathToFileURL(file).href}?${Date.now()}`)).default;
  const errors = validateScene(scene);
  if (errors.length) throw new Error(`scenes/${name}.scene.mjs:\n${errors.map((e) => `  ${e}`).join('\n')}`);
  return scene;
}

// ---------- the browser ----------

// A plain arrow pointer. Playwright has no visible cursor of its own.
const CURSOR = () => {
  const install = () => {
    const c = document.createElement('div');
    c.innerHTML = '<svg width="26" height="26" viewBox="0 0 26 26"><path d="M3 2 L3 21 L8 16.5 L11.5 24 L14.5 22.7 L11 15.3 L17.5 15.3 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    c.style.cssText = 'position:fixed;z-index:2147483647;left:0;top:0;width:26px;height:26px;pointer-events:none;transform-origin:3px 2px;display:none;transition:transform 110ms ease-out';
    document.body.appendChild(c);
    const saved = JSON.parse(sessionStorage.getItem('__cur') ?? 'null');
    const place = (x, y) => { c.style.left = `${x - 3}px`; c.style.top = `${y - 2}px`; c.style.display = 'block'; };
    if (saved) place(saved.x, saved.y);
    addEventListener('mousemove', (e) => { place(e.clientX, e.clientY); sessionStorage.setItem('__cur', JSON.stringify({ x: e.clientX, y: e.clientY })); }, true);
    addEventListener('mousedown', () => (c.style.transform = 'scale(0.82)'), true);
    addEventListener('mouseup', () => (c.style.transform = 'scale(1)'), true);
  };
  if (document.body) install(); else addEventListener('DOMContentLoaded', install);
};

// The window is laid out at 1600x1000 CSS px with no viewport emulation, so the CDP screencast
// delivers frames at the device scale (3200x2000 at scale 2), not at CSS size. Signals are
// left to this script, so a SIGINT, SIGTERM or SIGHUP cannot close the browser before restore runs.
async function launch(scene, { cursor = false } = {}) {
  const scale = scene.scale ?? 2;
  const browser = await chromium.launch({
    args: [`--force-device-scale-factor=${scale}`, `--window-size=${VIEW.width},${VIEW.height}`],
    handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
  });
  const auth = authFile(scene.url);
  const ctx = await browser.newContext({ viewport: null, storageState: existsSync(auth) ? auth : undefined });
  if (cursor) await ctx.addInitScript(CURSOR);
  const page = await ctx.newPage();
  return { browser, ctx, page, scale };
}

// Opens the scene's url, stops on a login page, runs `before`.
async function arrive(scene, h, scale) {
  const { page } = h;
  await page.goto(scene.url, { waitUntil: 'load' });
  await sleep(1500);
  const at = new URL(page.url()), want = new URL(scene.url);
  if (at.origin !== want.origin || /\/(login|signin|sign-in|auth)\b/i.test(at.pathname)) {
    throw new Error(`the saved login for ${want.host} has expired: run node record.mjs login ${want.origin}`);
  }
  const got = await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]);
  if (got[0] !== VIEW.width || got[1] !== VIEW.height || got[2] !== scale) {
    throw new Error(`the browser window is ${got[0]}x${got[1]} at scale ${got[2]}, not ${VIEW.width}x${VIEW.height} at ${scale}`);
  }
  if (scene.before) await scene.before(h);
}

// ---------- helpers given to do, check, mark, before and restore ----------

export function makeHelpers(page, { events = null, now = () => 0 } = {}) {
  const loc = (target) => (typeof target === 'string' ? page.locator(target) : target).first();
  const stamp = () => +now().toFixed(3);
  const record = (e) => events?.events.push({ ...e, t: stamp() });
  let at = { x: VIEW.width * 0.6, y: VIEW.height * 0.55 };

  const box = async (target) => {
    const b = await loc(target).boundingBox();
    if (!b) throw new Error(`${target} has no box on screen`);
    return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) };
  };
  // Playwright teleports the mouse; an eased glide reads as a person moving it.
  async function glide(x, y, ms = 650) {
    const from = at, n = Math.max(12, Math.round(ms / 16));
    for (let k = 1; k <= n; k++) {
      const t = k / n, e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      await page.mouse.move(from.x + (x - from.x) * e, from.y + (y - from.y) * e);
      await sleep(16);
    }
    at = { x, y };
  }
  // Brings an element into view the way a person would: the wheel over it, clear of the edges.
  async function reveal(target) {
    for (let i = 0; i < 60; i++) {
      const b = await box(target);
      const over = b.y + b.h - (VIEW.height - 180), under = 120 - b.y;
      if (over <= 0 && under <= 0) return;
      const x = b.x + b.w / 2, y = Math.min(Math.max(b.y, 120), VIEW.height - 120);
      if (Math.hypot(at.x - x, at.y - y) > 4) await glide(x, y, 400);
      await page.mouse.wheel(0, over > 0 ? Math.min(over + 8, 45) : -Math.min(under + 8, 45));
      await sleep(26);
      if (Math.abs((await box(target)).y - b.y) < 1) return;
    }
  }
  // force: after the mouse click, also click the element itself if it is still there (menu
  // items that close on mousedown and miss the mouseup).
  async function click(target, name = String(target), { force = false } = {}) {
    const l = loc(target);
    await l.waitFor({ state: 'visible' });
    await reveal(l);
    await sleep(150);
    const b = await box(l);
    await glide(b.x + b.w / 2, b.y + b.h / 2);
    await sleep(220);
    record({ kind: 'click', name, x: b.x + b.w / 2, y: b.y + b.h / 2, box: b });
    await page.mouse.down(); await sleep(90); await page.mouse.up();
    if (force && await l.isVisible().catch(() => false)) await l.click({ force: true, timeout: 1500 }).catch(() => {});
  }
  async function type(target, text, name = String(target)) {
    await click(target, name);
    await sleep(250);
    record({ kind: 'type-start', name, text, box: await box(target) });
    await page.keyboard.type(text, { delay: 42 });
    record({ kind: 'type-end', name });
  }
  async function hover(target, seconds = 0.9, name = String(target)) {
    const b = await box(target);
    await glide(b.x + b.w / 2, b.y + b.h / 2);
    record({ kind: 'hover', name, x: b.x + b.w / 2, y: b.y + b.h / 2, box: b });
    await sleep(seconds * 1000);
  }
  const pause = (seconds) => sleep(seconds * 1000);
  const note = (name) => { record({ kind: 'note', name }); if (events) console.log(`note ${name} @${now().toFixed(1)}s`); };
  async function markBox(name, target) {
    const b = await box(target);
    if (events) events.marks[name] = { t: stamp(), ...b };
    return b;
  }
  // Clicks the switch's visible track; if that did not flip it, clicks the input; then throws
  // if it is still not in the state wanted.
  async function toggle(name, sw, want) {
    await click(sw.locator('xpath=..'), name);
    await sleep(700);
    let state = await sw.isChecked();
    if (state !== want) { await sw.click({ force: true }); await sleep(700); state = await sw.isChecked(); }
    if (state !== want) throw new Error(`${name}: the switch is ${state ? 'on' : 'off'}, wanted ${want ? 'on' : 'off'}`);
    record({ kind: 'state', name, checked: state });
  }
  // A fresh chat, so no earlier history is on screen: a button named "New chat" or "Start new
  // chat", and the same button in a dialog if the app asks to confirm.
  async function newChat() {
    const name = /^(start )?new chat$/i;
    const button = page.getByRole('button', { name }).first();
    try {
      await button.waitFor({ state: 'visible', timeout: 10000 });
    } catch {
      throw new Error('newChat() found no "New chat" or "Start new chat" button: start the chat with the app\'s own control from probe.txt instead');
    }
    await button.click();
    const confirm = page.getByRole('dialog').getByRole('button', { name });
    if (await confirm.waitFor({ state: 'visible', timeout: 1500 }).then(() => true, () => false)) await confirm.click();
    await sleep(1500);
  }
  // Waits until the answer stops changing. Clicks buttons whose names match `approve` (an
  // approval card's Allow, a plan's Confirm), then moves the cursor off the answer. An approval
  // card is a live status card with buttons, whatever its title ("Approval needed", "Save
  // this file?"); one that no pattern matches stops the wait, since the turn waits on it for good.
  async function waitForAnswer({ approve = [], timeout = 240 } = {}) {
    const cards = page.getByRole('status').filter({ has: page.getByRole('button') });
    const start = Date.now(), seconds = () => (Date.now() - start) / 1000;
    let last = '', stable = Date.now(), approvals = 0, plans = 0, generating = false;
    while (seconds() < timeout) {
      await sleep(250);
      if (!generating && await page.getByText(/^Generating/).count()) { generating = true; note('generating'); }
      let acted = false;
      for (const re of approve) {
        const button = page.getByRole('button', { name: re });
        if (!(await button.count()) || !(await button.first().isVisible()) || !(await button.first().isEnabled())) continue;
        // An approval if the button sits on a status card, else a plan's Confirm.
        const card = page.getByRole('status').filter({ has: button.first() }).last();
        if (await card.count()) {
          approvals++;
          note(`approval-${approvals}-visible`);
          await sleep(1600);
          await markBox(`approval-${approvals}`, card);
          await click(button, `allow-once-${approvals}`);
        } else {
          plans++;
          note(`plan-${plans}-visible`);
          await sleep(1200);
          await click(button, `confirm-${plans}`);
        }
        await sleep(350);
        await glide(VIEW.width * 0.77, VIEW.height * 0.93, 700);
        await sleep(250);
        stable = Date.now();
        acted = true;
        break;
      }
      if (acted) continue;
      if (Date.now() - stable > 2500 && await cards.last().isVisible().catch(() => false)) {
        const names = await cards.last().getByRole('button').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label') || b.innerText.trim()));
        throw new Error(`an approval card is waiting with the buttons ${names.map((n) => `"${n}"`).join(', ')}, and no approve pattern matches one: add a pattern for the button that approves`);
      }
      const busy = await page.getByRole('button', { name: 'Stop generating' }).count();
      const text = await page.locator('[role="log"], body').last().innerText().catch(() => '');
      if (text !== last) { last = text; stable = Date.now(); }
      if (!busy && Date.now() - stable > 2500 && seconds() > 6) { note('answer-done'); return { approvals, plans }; }
    }
    throw new Error(`the answer was still changing after ${timeout} s`);
  }
  // Marks each block of the newest answer (paragraphs, lists, then its tool chips if it has
  // any) as <name>-0, <name>-1 … and <name>-chips, and keeps their text in events.json.
  // `message` finds every answer in the chat (a CSS selector or a locator); `chips` is a CSS
  // selector, inside one answer, for the group that lists the tools it used.
  async function markAnswer(name = 'answer', { message, chips } = {}) {
    if (!message) throw new Error('markAnswer needs { message }: a CSS selector or locator that finds each answer in the chat');
    const answers = typeof message === 'string' ? page.locator(message) : message;
    const blocks = !(await answers.count()) ? [] : await answers.last().evaluate((msg, chips) => {
      const g = chips ? msg.querySelector(chips) : null;
      const out = [];
      const walk = (el) => {
        for (const c of el.children) {
          if (c === g) continue;
          if (/^(P|UL|OL|H[1-6]|TABLE|BLOCKQUOTE)$/.test(c.tagName)) {
            const r = c.getBoundingClientRect();
            if (r.height > 2) out.push({ tag: c.tagName, text: c.innerText.slice(0, 400), x: r.x, y: r.y, w: r.width, h: r.height });
          } else walk(c);
        }
      };
      walk(msg);
      if (g) {
        const r = g.getBoundingClientRect();
        out.push({ tag: 'CHIPS', text: g.innerText, x: r.x, y: r.y, w: r.width, h: r.height });
      }
      return out;
    }, chips ?? null);
    if (!blocks.length) throw new Error('there is no answer on screen to mark');
    blocks.forEach((b, i) => {
      if (events) events.marks[b.tag === 'CHIPS' ? `${name}-chips` : `${name}-${i}`] = { t: stamp(), x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.w.toFixed(1), h: +b.h.toFixed(1) };
    });
    if (events) events.answers = { ...events.answers, [name]: blocks.map((b) => ({ tag: b.tag, text: b.text })) };
    return blocks;
  }
  return { page, click, type, hover, pause, note, toggle, newChat, waitForAnswer, markAnswer, glide, box, mark: markBox };
}

// ---------- steps ----------

async function perform(scene, h, events, now) {
  for (const [i, step] of scene.steps.entries()) {
    const what = `step ${i + 1}${step.say ? ` ("${step.say}")` : ''}`;
    events?.events.push({ kind: 'step', index: i + 1, t: +now().toFixed(3) });
    if (step.say) events?.events.push({ kind: 'say', text: step.say, t: +now().toFixed(3) });
    try {
      await step.do?.(h);
      if (step.check) await step.check(h).first().waitFor({ state: 'visible', timeout: (step.timeout ?? 15) * 1000 });
      for (const [name, target] of Object.entries(step.mark ?? {})) await h.mark(name, target(h));
    } catch (e) {
      throw new Error(`${what} did not happen on screen: ${e.message.split('\n')[0]}`);
    }
  }
}

// ---------- restore ----------

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Written to a temporary file and renamed, so a kill mid-write cannot leave half a file.
async function writeJson(file, value) {
  await writeFile(`${file}.tmp`, JSON.stringify(value, null, 1));
  await rename(`${file}.tmp`, file);
}

// A value restore.json can keep exactly: anything else could never be set back. A function, a
// Date, a Map or a Playwright locator would be saved as something else, or dropped.
function savable(name, value) {
  if (value === undefined) throw new Error(`could not read ${name}: its read returned nothing (a missing return?)`);
  const text = JSON.stringify(value);
  if (text === undefined || !isDeepStrictEqual(JSON.parse(text), value)) {
    throw new Error(`could not read ${name}: its read returned ${typeof value === 'object' ? value?.constructor?.name ?? 'an object' : typeof value}, which restore.json cannot keep exactly`);
  }
  return value;
}

// Reads each setting the scene names, each from a freshly opened page.
async function readSettings(scene) {
  const values = {};
  if (!scene.restore || !Object.keys(scene.restore).length) return values;
  const { browser, page, scale } = await launch(scene);
  try {
    for (const [name, entry] of Object.entries(scene.restore)) {
      const h = makeHelpers(page);
      await arrive(scene, h, scale);
      await entry.open?.(h);
      values[name] = savable(name, await entry.read(h));
      console.log(`read ${name}: ${JSON.stringify(values[name])}`);
    }
  } finally { await browser.close().catch(() => {}); }
  return values;
}

// Sets each setting back in a fresh browser and re-reads it. Every entry is tried, even after
// one fails; returns { name: why } for each entry that is not back at its saved value.
async function putBack(scene, values, names = Object.keys(values)) {
  const failures = {};
  if (!names.length) return failures;
  let session;
  try {
    session = await launch(scene);
  } catch (e) {
    for (const name of names) failures[name] = `the browser did not start: ${e.message.split('\n')[0]}`;
    return failures;
  }
  const { browser, page, scale } = session;
  try {
    for (const name of names) {
      const h = makeHelpers(page), entry = scene.restore?.[name];
      try {
        if (!entry) throw new Error('the scene file has no restore entry with this name any more');
        if (!(name in values)) throw new Error('restore.json has no saved value for it');
        await arrive(scene, h, scale);
        await entry.open?.(h);
        const was = await entry.read(h);
        if (same(was, values[name])) { console.log(`${name} is still ${JSON.stringify(values[name])}`); continue; }
        await entry.set(h, values[name]);
        // Re-read from a freshly loaded page: it shows what the app kept, not what this page shows.
        await arrive(scene, h, scale);
        await entry.open?.(h);
        const now = await entry.read(h);
        if (!same(now, values[name])) throw new Error(`it did not go back to ${JSON.stringify(values[name])}: it reads ${JSON.stringify(now)}`);
        console.log(`set ${name} back to ${JSON.stringify(values[name])} (it was ${JSON.stringify(was)})`);
      } catch (e) {
        failures[name] = e.message.split('\n')[0];
        console.error(`could not put back ${name}: ${failures[name]}`);
      }
    }
  } finally { await browser.close().catch(() => {}); }
  return failures;
}

// Marks the file restored only when every entry is back; otherwise keeps it unrestored, with
// each failure by name, and throws.
async function restoreFile(film, file, sceneName) {
  const saved = JSON.parse(await readFile(file, 'utf8'));
  const scene = await loadScene(film, sceneName);
  const failures = await putBack(scene, saved.values, saved.names ?? Object.keys(saved.values));
  const names = Object.keys(failures);
  if (!names.length) {
    await writeJson(file, { ...saved, restored: true, restoredAt: new Date().toISOString(), failures: undefined });
    return;
  }
  await writeJson(file, { ...saved, restored: false, failures });
  const where = relative(film, dirname(file));
  throw new Error(`${where}: ${names.length === 1 ? 'one setting is' : `${names.length} settings are`} not back: ${names.map((n) => `"${n}" (${failures[n]})`).join(', ')}. ` +
    `Put ${names.length === 1 ? 'it' : 'them'} back by hand or fix the restore entry in scenes/${sceneName}.scene.mjs, then run node record.mjs ${film} restore ${sceneName} --out ${dirname(where)}`);
}

// Every take that ended without restoring (a SIGKILL, a closed laptop), in any out folder. Each
// is tried even when one fails; then one error names every take still not back.
async function restoreLeftovers(film) {
  const stuck = [];
  for (const dir of await readdir(film, { withFileTypes: true })) {
    if (!dir.isDirectory() || dir.name === 'scenes') continue;
    for (const sub of await readdir(join(film, dir.name), { withFileTypes: true }).catch(() => [])) {
      const file = join(film, dir.name, sub.name, 'restore.json');
      if (!sub.isDirectory() || !existsSync(file)) continue;
      if (JSON.parse(await readFile(file, 'utf8')).restored) continue;
      console.log(`${dir.name}/${sub.name} did not finish: putting its settings back first`);
      await restoreFile(film, file, sub.name).catch((e) => stuck.push(e.message));
    }
  }
  if (stuck.length) throw new Error(stuck.join('\n'));
}

const SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };

// Runs `body` with the scene's settings read first and put back afterwards, whatever happens:
// a thrown error, SIGINT, SIGTERM or SIGHUP. body gets onStop(close) to name the take's browser.
// A signal closes that browser (or closes it the moment it has launched), and restore starts
// only once it is closed or the body has ended, so nothing can change a setting after restore
// has read it. If the body failed and restore fails too, both are reported.
export async function guarded(film, scene, dir, sceneName, body, { replace = false } = {}) {
  let stopping = null, close = null, bodyError = null, closedAfterSignal;
  const signalled = new Promise((ok) => { closedAfterSignal = ok; });
  const shut = () => close().catch(() => {}).finally(closedAfterSignal);
  const onStop = (fn) => { close = fn; if (stopping) shut(); };
  const handlers = Object.fromEntries(Object.keys(SIGNALS).map((signal) => [signal, () => {
    if (stopping) return;
    stopping = signal;
    console.log(`${signal}: stopping the take and putting the settings back`);
    if (close) shut();
  }]));
  for (const [signal, handler] of Object.entries(handlers)) process.on(signal, handler);
  const file = join(dir, 'restore.json');
  let values;
  try {
    values = await readSettings(scene);
  } catch (e) {
    for (const [signal, handler] of Object.entries(handlers)) process.off(signal, handler);
    throw e;
  }
  // An old take is deleted only once the reads have worked, so a failed read loses no footage.
  if (replace && !stopping) await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  await writeJson(file, { scene: sceneName, names: Object.keys(values), values, restored: false, readAt: new Date().toISOString() });
  // The body ending, or a signal with the take's browser closed: then it cannot change anything.
  // A signal during the reads skips the take; the restore below then only confirms each value.
  const running = stopping ? Promise.resolve() : Promise.resolve().then(() => body(onStop)).then(() => {}, (e) => { bodyError = e; });
  await Promise.race([running, signalled]);
  try {
    await restoreFile(film, file, sceneName);
  } catch (e) {
    if (!bodyError) bodyError = e;
    else console.error(e.message);
  } finally {
    for (const [signal, handler] of Object.entries(handlers)) process.off(signal, handler);
  }
  if (stopping) process.exit(SIGNALS[stopping]);
  if (bodyError) throw bodyError;
}

// Times in a take: frames count from the first frame's own timestamp, and so do events, so an
// event and the frame that shows it line up. Both are epoch seconds.
export function frameClock() {
  let t0 = null;
  return {
    frame: (timestamp) => { if (t0 === null) t0 = timestamp; return +(timestamp - t0).toFixed(4); },
    now: (seconds = Date.now() / 1000) => (t0 === null ? 0 : seconds - t0),
    started: () => t0 !== null,
  };
}

// ---------- commands ----------

async function recordScene(film, sceneName, out, replace) {
  await restoreLeftovers(film);
  const scene = await loadScene(film, sceneName);
  const dir = join(film, out, sceneName);
  if (existsSync(dir) && !replace) throw new Error(`${out}/${sceneName} already holds a take: pass --replace to record over it, or --out to record beside it`);
  await guarded(film, scene, dir, sceneName, async (onStop) => {
    console.log(`taking ${out}/${sceneName}`);
    const { browser, ctx, page, scale } = await launch(scene, { cursor: true });
    onStop(() => browser.close());
    const events = { scene: sceneName, viewport: VIEW, frameScale: scale, events: [], marks: {} };
    const clock = frameClock();
    const now = () => clock.now();
    try {
      const h = makeHelpers(page, { events, now });
      await arrive(scene, h, scale);
      await page.mouse.move(VIEW.width * 0.6, VIEW.height * 0.55);
      // Screencast: every distinct frame at the device resolution, JPEG q95.
      const cdp = await ctx.newCDPSession(page);
      const frames = [], writes = [];
      cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
        cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
        const file = `f_${String(frames.length + 1).padStart(6, '0')}.jpg`;
        writes.push(writeFile(join(dir, file), Buffer.from(data, 'base64')));
        frames.push({ file, t: clock.frame(metadata.timestamp) });
      });
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, maxWidth: VIEW.width * scale, maxHeight: VIEW.height * scale, everyNthFrame: 1 });
      while (!clock.started()) { await page.mouse.move(VIEW.width * 0.6 + 1, VIEW.height * 0.55); await sleep(50); }
      await sleep(1200);
      await perform(scene, h, events, now);
      await sleep(800);
      events.end = +now().toFixed(3);
      await cdp.send('Page.stopScreencast');
      await sleep(300);
      await Promise.all(writes);
      // The screencast sends a frame only when the picture changes, so a still end of take has no
      // frame of its own: the last picture is listed again at the end, where late marks sit.
      if (events.end > frames.at(-1).t) frames.push({ file: frames.at(-1).file, t: events.end });
      await writeFile(join(dir, 'frames.json'), JSON.stringify({ count: frames.length, duration: frames.at(-1).t, viewport: VIEW, frames }));
      await writeFile(join(dir, 'events.json'), JSON.stringify(events, null, 1));
      console.log(`${out}/${sceneName}: ${frames.length} frames, ${frames.at(-1).t.toFixed(1)} s, ${Object.keys(events.marks).length} marks`);
    } finally { await browser.close().catch(() => {}); }
  }, { replace });
  await pack(dir, `${out}/${sceneName}`);
}

async function pack(dir, name) {
  const r = await packTake(dir);
  console.log(r.packed ? `${name}: packed ${r.frames} frames into frames.mp4` : `${name}: already packed`);
}

async function probeScene(film, sceneName, out = 'probe') {
  await restoreLeftovers(film);
  const scene = await loadScene(film, sceneName);
  const dir = join(film, out, sceneName);
  await guarded(film, scene, dir, sceneName, async (onStop) => {
    const { browser, page, scale } = await launch(scene, { cursor: true });
    onStop(() => browser.close());
    try {
      const h = makeHelpers(page);
      let failed = null;
      try {
        await arrive(scene, h, scale);
        await perform(scene, h, null, () => 0);
      } catch (e) { failed = e; }
      await page.screenshot({ path: join(dir, 'probe.png') });
      await writeFile(join(dir, 'probe.txt'), `${page.url()}\n\n${await page.locator('body').ariaSnapshot()}\n`);
      console.log(failed ? `${failed.message}\nThe screen as it was then: ${join(dir, 'probe.png')} and probe.txt` : `all ${scene.steps.length} steps ran; the screen at the end: ${join(dir, 'probe.png')} and probe.txt`);
      if (failed) process.exitCode = 1;
    } finally { await browser.close().catch(() => {}); }
  });
}

async function login(url) {
  if (!url) throw new Error('usage: node record.mjs login <url>');
  const file = authFile(url);
  await mkdir(dirname(file), { recursive: true });
  const browser = await chromium.launch({ headless: false });
  const ctx = await browser.newContext({ viewport: VIEW });
  const page = await ctx.newPage();
  await page.goto(url);
  console.log('Log in in the browser window that just opened, then close the window.');
  // Saved again and again rather than on close: once the window is gone the session is gone.
  const save = () => ctx.storageState({ path: file, indexedDB: true }).catch(() => {});
  const timer = setInterval(save, 2000);
  await new Promise((done) => { page.on('close', done); browser.on('disconnected', done); });
  clearInterval(timer);
  await browser.close().catch(() => {});
  console.log(`Saved the login to ${file}. It holds a live session: do not share or commit it.`);
}

const USAGE = `usage:
  node record.mjs login <url>
  node record.mjs <film> probe <scene> [--out <dir>]
  node record.mjs <film> record <scene> [--out <dir>] [--replace]
  node record.mjs <film> restore <scene> [--out <dir>]
  node record.mjs <film> pack <scene> [--out <dir>]`;

async function main() {
  const args = process.argv.slice(2);
  const flag = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const outFlag = flag('out'), out = outFlag ?? 'rec';
  const replace = args.includes('--replace');
  const [first, command, sceneName] = args.filter((a) => a !== '--replace');
  if (first === 'login') return login(command);
  if (!first || !command || !sceneName || !['probe', 'record', 'restore', 'pack'].includes(command)) throw new Error(USAGE);
  const film = resolve(first);
  if (!existsSync(film)) throw new Error(`there is no film folder ${film}`);
  if (command === 'record') return recordScene(film, sceneName, out, replace);
  if (command === 'probe') return probeScene(film, sceneName, outFlag ?? 'probe');
  if (command === 'pack') {
    if (!existsSync(join(film, out, sceneName, 'frames.json'))) throw new Error(`there is no take ${out}/${sceneName} to pack`);
    return pack(join(film, out, sceneName), `${out}/${sceneName}`);
  }
  const file = join(film, out, sceneName, 'restore.json');
  if (!existsSync(file)) throw new Error(`there is no ${out}/${sceneName}/restore.json to restore from`);
  await restoreFile(film, file, sceneName);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
