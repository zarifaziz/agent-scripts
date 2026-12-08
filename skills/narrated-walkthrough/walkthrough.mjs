#!/usr/bin/env node
// Turn a walkthrough file into a narrated, captioned mp4.
//
//   node walkthrough.mjs login <app-url>
//   node walkthrough.mjs probe <name>.walk.mjs
//   node walkthrough.mjs record <name>.walk.mjs
//
// Run both from the walkthroughs folder. Playwright is resolved from that
// folder's node_modules, and saved logins live in its auth/ directory.
//
// The voice is generated before anything is recorded. Each step is then held on
// screen for as long as its line takes to say, so speech and picture cannot
// drift apart and nothing has to be frozen afterwards.

import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

const OPENAI_BASE = process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1";
// Pinned rather than the alias: separate calls on the same snapshot sound more
// like one speaker, and a silent model upgrade would change the voice mid-library.
const DEFAULT_MODEL = "gpt-4o-mini-tts-2025-12-15";
const DEFAULT_VOICE = "marin";
const DEFAULT_INSTRUCTIONS =
  "Voice: calm, warm, confident product presenter. Pace: measured, slightly slower than conversation. " +
  "Tone: clear and friendly, not salesy. Keep volume and energy the same on every line.";

// Laid out at the full video size. Playwright records frames at the layout
// size whatever the device scale, so a smaller layout would only be upscaled
// and its text would come out soft.
const FRAME = { width: 1920, height: 1080 };
const VIEWPORT = FRAME;

const TAIL = 0.4; // silence after each line so the next one does not clip onto it
const SETTLE = 1.0; // how long a result stays on screen after it appears
const CUT_AFTER = 3; // a step whose action outlasts its line by more than this gets a jump cut
const TITLE_SECONDS = 2.5;
const END_SECONDS = 3;

function playwright() {
  const require = createRequire(join(process.cwd(), "package.json"));
  try {
    return require("playwright");
  } catch {
    throw new Error(
      "Playwright is not installed in this folder. Run:\n" +
        "  npm install playwright --registry https://registry.npmjs.org\n" +
        "  npx playwright install chromium",
    );
  }
}

const authPath = (url) => join(process.cwd(), "auth", `${new URL(url).host}.json`);

const CURSOR_OVERLAY = () => {
  // Playwright's video has no pointer. Without one, the UI changes with nothing
  // visibly causing it. The position is kept in sessionStorage so the dot does
  // not jump to the corner after every page load.
  const install = () => {
    const dot = document.createElement("div");
    dot.style.cssText = [
      "position:fixed", "z-index:2147483647", "width:22px", "height:22px", "margin:-11px 0 0 -11px",
      "border-radius:50%", "background:rgba(255,64,64,0.45)", "border:2px solid rgba(255,255,255,0.95)",
      "box-shadow:0 0 0 1px rgba(0,0,0,0.25)", "pointer-events:none", "transition:transform 90ms ease-out",
    ].join(";");
    const place = (x, y) => {
      dot.style.left = `${x}px`;
      dot.style.top = `${y}px`;
      dot.style.display = "block";
    };
    const saved = JSON.parse(sessionStorage.getItem("__walkthroughCursor") ?? "null");
    if (saved) place(saved.x, saved.y);
    else dot.style.display = "none";
    document.body.appendChild(dot);

    addEventListener("mousemove", (e) => {
      place(e.clientX, e.clientY);
      sessionStorage.setItem("__walkthroughCursor", JSON.stringify({ x: e.clientX, y: e.clientY }));
    }, true);
    addEventListener("mousedown", () => (dot.style.transform = "scale(2.1)"), true);
    addEventListener("mouseup", () => (dot.style.transform = "scale(1)"), true);
  };
  if (document.body) install();
  else addEventListener("DOMContentLoaded", install);
};

async function probeDuration(file) {
  const { stdout } = await run("ffprobe", [
    "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", file,
  ]);
  const seconds = Number.parseFloat(stdout.trim());
  if (!Number.isFinite(seconds)) throw new Error(`Could not read the length of ${file}`);
  return seconds;
}

// Cached by everything that shapes the audio, so re-recording after fixing a
// step costs nothing and keeps the takes you already liked.
async function speak(text, voice, cacheDir) {
  const key = createHash("sha256")
    .update(JSON.stringify([voice.model, voice.voice, voice.instructions, text]))
    .digest("hex")
    .slice(0, 16);
  const path = join(cacheDir, `${key}.wav`);
  if (existsSync(path)) return path;

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY is not set.");
  const res = await fetch(`${OPENAI_BASE}/audio/speech`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: voice.model,
      voice: voice.voice,
      instructions: voice.instructions,
      input: text,
      response_format: "wav",
    }),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 500);
    if (res.status === 401) throw new Error(`OpenAI rejected OPENAI_API_KEY: ${detail}`);
    throw new Error(`OpenAI returned ${res.status}: ${detail}`);
  }
  await writeFile(path, Buffer.from(await res.arrayBuffer()));
  return path;
}

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// Single quotes: this goes inside a double-quoted style attribute.
const FONT = `-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif`;

const captionHtml = (text) => `
  <body style="margin:0;width:${FRAME.width}px;height:${FRAME.height}px;display:flex;align-items:flex-end;justify-content:center;font-family:${FONT}">
    <div style="margin-bottom:56px;max-width:1500px;padding:16px 30px;border-radius:14px;background:rgba(0,0,0,0.74);color:#fff;font-size:40px;line-height:1.3;text-align:center">${escapeHtml(text)}</div>
  </body>`;

const cardHtml = (heading, sub, footer) => `
  <body style="margin:0;width:${FRAME.width}px;height:${FRAME.height}px;display:flex;flex-direction:column;align-items:center;justify-content:center;
               background:linear-gradient(135deg,#0f172a,#1e293b);color:#f8fafc;font-family:${FONT};text-align:center">
    <div style="font-size:76px;font-weight:600;max-width:1600px;line-height:1.15">${escapeHtml(heading)}</div>
    ${sub ? `<div style="margin-top:28px;font-size:38px;color:#cbd5e1;max-width:1500px">${escapeHtml(sub)}</div>` : ""}
    <div style="position:absolute;bottom:56px;font-size:26px;color:#94a3b8">${escapeHtml(footer)}</div>
  </body>`;

// Cards and captions are drawn by the browser rather than ffmpeg, because the
// common ffmpeg builds (Homebrew's included) ship without the text filters.
async function renderImages(browser, walk, work) {
  const page = await browser.newPage({ viewport: FRAME });
  const shoot = async (html, name, transparent) => {
    await page.setContent(html);
    const path = join(work, name);
    await page.screenshot({ path, omitBackground: transparent });
    return path;
  };
  const recorded = new Date().toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const images = {
    title: await shoot(cardHtml(walk.title, walk.subtitle, "Narrated by an AI voice"), "title.png", false),
    end: await shoot(cardHtml(walk.end ?? walk.title, null, `Recorded ${recorded} · Narrated by an AI voice`), "end.png", false),
    captions: [],
  };
  for (const [i, step] of walk.steps.entries()) {
    images.captions.push(await shoot(captionHtml(step.say), `caption-${i}.png`, true));
  }
  await page.close();
  return images;
}

function makeHelpers(page) {
  const asLocator = (target) => (typeof target === "string" ? page.locator(target) : target).first();
  let at = { x: VIEWPORT.width / 2, y: VIEWPORT.height / 2 };

  // Playwright teleports the mouse. An eased glide reads as a person moving it.
  async function glide(x, y) {
    const from = at;
    const n = 24;
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      await page.mouse.move(from.x + (x - from.x) * e, from.y + (y - from.y) * e);
      await sleep(16);
    }
    at = { x, y };
  }

  async function click(target) {
    const loc = asLocator(target);
    await loc.waitFor({ state: "visible" });
    await loc.scrollIntoViewIfNeeded();
    const box = await loc.boundingBox();
    await glide(box.x + box.width / 2, box.y + box.height / 2);
    await sleep(250);
    await loc.click();
  }

  async function type(target, text) {
    await click(target);
    await asLocator(target).pressSequentially(text, { delay: 50 });
  }

  const pause = (seconds) => sleep(seconds * 1000);

  return { page, click, type, pause, asLocator };
}

async function perform(page, walk, lines) {
  const helpers = makeHelpers(page);
  const origin = Date.now();
  const now = () => (Date.now() - origin) / 1000;

  await page.goto(walk.url, { waitUntil: "load" });
  if (new URL(page.url()).origin !== new URL(walk.url).origin) {
    throw new Error(
      `Opening ${walk.url} landed on ${page.url()}, which looks like a login page.\n` +
        `Log in again with: node walkthrough.mjs login ${walk.url}`,
    );
  }
  await sleep(1000);

  const timeline = [];
  for (const [i, step] of walk.steps.entries()) {
    const start = now();
    try {
      await step.do?.(helpers);
      if (step.check) {
        await helpers.asLocator(step.check(helpers)).waitFor({ state: "visible", timeout: (step.timeout ?? 15) * 1000 });
      }
    } catch (error) {
      throw new Error(`Step ${i + 1} did not happen on screen: "${step.say}"\n${error.message}`);
    }
    const done = now();
    const end = Math.max(start + lines[i], done + SETTLE);
    await sleep((end - now()) * 1000);
    timeline.push({ start, done, end });
  }
  return timeline;
}

// Everything before the first step (page load, login redirects) is never used.
// A step whose action ran far past its line keeps the line and the result, and
// drops the waiting in between.
function cutPieces(timeline, lines, videoLength) {
  const pieces = [];
  const cuts = [];
  timeline.forEach(({ start, done, end }, i) => {
    const clamp = (t) => Math.min(t, videoLength);
    if (done - start > lines[i] + CUT_AFTER) {
      pieces.push({ from: start, to: clamp(start + lines[i]), step: i });
      pieces.push({ from: clamp(done - 0.5), to: clamp(end), step: null });
      cuts.push({ step: i + 1, seconds: done - 0.5 - (start + lines[i]) });
    } else {
      pieces.push({ from: start, to: clamp(end), step: i });
    }
  });
  return { pieces: pieces.filter((p) => p.to - p.from > 0.05), cuts };
}

function filterGraph(pieces, inputs) {
  const parts = [];
  const silence = (label, seconds) =>
    parts.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${seconds.toFixed(3)}[${label}]`);
  const still = (input, label) => parts.push(`[${input}:v]fps=30,format=yuv420p,setsar=1[${label}]`);

  still(inputs.title, "vt");
  silence("at", TITLE_SECONDS);

  pieces.forEach((p, k) => {
    const length = p.to - p.from;
    const cut = `[0:v]trim=start=${p.from.toFixed(3)}:end=${p.to.toFixed(3)},setpts=PTS-STARTPTS,fps=30,` +
      `scale=${FRAME.width}:${FRAME.height},setsar=1`;
    if (p.step === null) {
      parts.push(`${cut},format=yuv420p[v${k}]`);
      silence(`a${k}`, length);
      return;
    }
    parts.push(`${cut}[raw${k}]`);
    parts.push(`[raw${k}][${inputs.captions[p.step]}:v]overlay=0:0,format=yuv420p[v${k}]`);
    parts.push(
      `[${inputs.clips[p.step]}:a]aformat=sample_rates=48000:channel_layouts=stereo,` +
        `apad=whole_dur=${length.toFixed(3)},atrim=duration=${length.toFixed(3)}[a${k}]`,
    );
  });

  still(inputs.end, "ve");
  silence("ae", END_SECONDS);

  const chain = ["[vt][at]", ...pieces.map((_, k) => `[v${k}][a${k}]`), "[ve][ae]"].join("");
  parts.push(`${chain}concat=n=${pieces.length + 2}:v=1:a=1[vout][amix]`);
  // Evens out the loudness differences between separately generated lines.
  parts.push(`[amix]loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[aout]`);
  return parts.join(";");
}

function srtTime(seconds) {
  const ms = Math.round(seconds * 1000);
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

function wrap(text, width = 42) {
  const out = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line && line.length + word.length + 1 > width) {
      out.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(line);
  return out.join("\n");
}

function srt(pieces, walk, lines) {
  let t = TITLE_SECONDS;
  const cues = [];
  for (const p of pieces) {
    if (p.step !== null) {
      cues.push(`${cues.length + 1}\n${srtTime(t)} --> ${srtTime(t + Math.min(lines[p.step], p.to - p.from))}\n${wrap(walk.steps[p.step].say)}\n`);
    }
    t += p.to - p.from;
  }
  return cues.join("\n");
}

async function login(url) {
  if (!url) throw new Error("Usage: node walkthrough.mjs login <app-url>");
  const { chromium } = playwright();
  const path = authPath(url);
  await mkdir(dirname(path), { recursive: true });

  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  await page.goto(url);
  console.log("Log in in the browser window that just opened, then close the window.");

  // Saved repeatedly rather than on close: once the window is gone the session
  // can no longer be read.
  const save = () => context.storageState({ path, indexedDB: true }).catch(() => {});
  const timer = setInterval(save, 2000);
  await new Promise((done) => {
    page.on("close", done);
    browser.on("disconnected", done);
  });
  clearInterval(timer);
  await browser.close().catch(() => {});
  console.log(`Saved the login to ${path}. It holds a live session, so do not share or commit it.`);
}

async function loadWalk(walkFile) {
  if (!walkFile) throw new Error("Pass a walkthrough file, e.g. document-generation.walk.mjs");
  const walkPath = resolve(walkFile);
  // The query string defeats Node's import cache, so an edited file is reread.
  return { walkPath, walk: (await import(`${pathToFileURL(walkPath).href}?${Date.now()}`)).default };
}

async function openApp(walk, recordVideo) {
  const { chromium } = playwright();
  const auth = authPath(walk.url);
  if (!existsSync(auth)) console.log(`No saved login for ${new URL(walk.url).host}, running logged out.`);
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: VIEWPORT,
    storageState: existsSync(auth) ? auth : undefined,
    recordVideo,
  });
  await context.addInitScript(CURSOR_OVERLAY);
  return { browser, context, page: await context.newPage() };
}

// Runs the steps written so far with no voice or video, then saves what the
// screen shows, so the next step can be written against the real page.
async function probe(walkFile) {
  const { walk } = await loadWalk(walkFile);
  const { browser, page } = await openApp(walk);
  try {
    await perform(page, walk, walk.steps.map(() => 0));
    console.log(`All ${walk.steps.length} steps ran.`);
  } catch (error) {
    console.log(`${error.message}\n\nSaving the screen as it was when that step failed.`);
  }
  await page.screenshot({ path: "probe.png" });
  await writeFile("probe.txt", `${page.url()}\n\n${await page.locator("body").ariaSnapshot()}\n`);
  await browser.close();
  console.log("Wrote probe.png (screenshot) and probe.txt (every role and name on the page).");
}

async function record(walkFile) {
  const { walkPath, walk } = await loadWalk(walkFile);
  const name = basename(walkPath).replace(/\.walk\.mjs$|\.mjs$/, "");
  const outDir = dirname(walkPath);
  const voice = {
    model: walk.model ?? DEFAULT_MODEL,
    voice: walk.voice ?? DEFAULT_VOICE,
    instructions: walk.instructions ?? DEFAULT_INSTRUCTIONS,
  };

  const cacheDir = join(outDir, ".voice");
  await mkdir(cacheDir, { recursive: true });
  console.log(`Voice ${voice.voice}, model ${voice.model}, ${walk.steps.length} lines.`);
  const clips = [];
  for (const [i, step] of walk.steps.entries()) {
    const path = await speak(step.say, voice, cacheDir);
    clips.push({ path, length: await probeDuration(path) });
    console.log(`  ${i + 1}. ${clips[i].length.toFixed(1)}s  ${step.say}`);
  }
  const lines = clips.map((c) => c.length + TAIL);

  const work = await mkdtemp(join(tmpdir(), "walkthrough-"));
  const { browser, context, page } = await openApp(walk, { dir: work, size: FRAME });

  let timeline;
  try {
    timeline = await perform(page, walk, lines);
  } finally {
    // The video file is only complete once the context closes.
    await context.close();
  }
  const video = await page.video().path();
  const images = await renderImages(browser, walk, work);
  await browser.close();

  const videoLength = await probeDuration(video);
  const { pieces, cuts } = cutPieces(timeline, lines, videoLength);
  for (const c of cuts) console.log(`Cut ${c.seconds.toFixed(1)}s of waiting from step ${c.step}.`);

  // Input order: recording, title, end, one caption per step, one clip per step.
  const n = walk.steps.length;
  const inputs = {
    title: 1,
    end: 2,
    captions: walk.steps.map((_, i) => 3 + i),
    clips: walk.steps.map((_, i) => 3 + n + i),
  };
  const out = join(outDir, `${name}.mp4`);
  await run("ffmpeg", [
    "-y", "-i", video,
    "-loop", "1", "-framerate", "30", "-t", String(TITLE_SECONDS), "-i", images.title,
    "-loop", "1", "-framerate", "30", "-t", String(END_SECONDS), "-i", images.end,
    ...images.captions.flatMap((p) => ["-i", p]),
    ...clips.flatMap((c) => ["-i", c.path]),
    "-filter_complex", filterGraph(pieces, inputs),
    "-map", "[vout]", "-map", "[aout]",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "23", "-r", "30",
    "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
    "-movflags", "+faststart",
    out,
  ], { maxBuffer: 64 * 1024 * 1024 });
  await writeFile(join(outDir, `${name}.srt`), srt(pieces, walk, lines));

  const length = await probeDuration(out);
  const mb = (await stat(out)).size / 1e6;
  console.log(`Wrote ${out} (${length.toFixed(0)}s, ${mb.toFixed(1)} MB) and ${name}.srt`);
  if (length > 150) console.log("Longer than 2.5 minutes. Viewers drop off after 2, so consider cutting steps.");
}

const [command, arg] = process.argv.slice(2);
const commands = { login, probe, record };
if (!commands[command]) {
  console.error(
    "Usage:\n  node walkthrough.mjs login <app-url>\n  node walkthrough.mjs probe <name>.walk.mjs\n  node walkthrough.mjs record <name>.walk.mjs",
  );
  process.exit(2);
}
commands[command](arg).catch((error) => {
  console.error(error.message);
  process.exit(1);
});
