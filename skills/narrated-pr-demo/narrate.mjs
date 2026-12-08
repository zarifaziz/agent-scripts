#!/usr/bin/env node
// Turn a Playwright video plus timed narration marks into a narrated mp4.
//
//   node narrate.mjs --video run.webm --marks marks.json --out demo.mp4
//
// marks.json: [{ "t": 0, "text": "We start on the project list." }, ...]
// where `t` is milliseconds from the start of the video.
//
// Video never runs ahead of the narration: when a mark's speech is longer than
// its slice of video, the last frame of that slice is frozen until the speech
// finishes. That keeps every line landing on the UI state it describes, which
// a single narration track laid over the whole video does not.
//
// Each line is also burned in as a caption over its slice, and written to a
// .srt next to the mp4, because most people first watch with the sound off.

import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { join, parse } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

const API = process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1";
const DEFAULT_VOICE = "cedar";
// Pinned to a snapshot so a silent model upgrade cannot change the voice between demos.
const DEFAULT_MODEL = "gpt-4o-mini-tts-2025-12-15";
const DEFAULT_INSTRUCTIONS =
  "Voice: calm, warm, confident presenter. Pace: measured, slightly slower than conversation. " +
  "Tone: clear and friendly, not salesy. Keep volume and energy the same on every line.";
// Breathing room after each line so the next one does not clip onto it.
const TAIL_SILENCE = 0.4;
// Shortest slice of video a narration line may sit on. Below this there is no
// frame for tpad to freeze.
const MIN_SLICE = 0.2;

// Run from the repo under test, which already has Playwright for its e2e suite.
function chromium() {
  const require = createRequire(join(process.cwd(), "package.json"));
  for (const name of ["playwright", "@playwright/test"]) {
    try {
      return require(name).chromium;
    } catch {}
  }
  throw new Error(
    "Playwright is not installed here. Run narrate.mjs from the repo you recorded in, or:\n" +
      "  npm install playwright --registry https://registry.npmjs.org && npx playwright install chromium",
  );
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith("--")) throw new Error(`Unexpected argument: ${argv[i]}`);
    args[argv[i].slice(2)] = argv[i + 1];
  }
  return args;
}

async function probeDuration(file) {
  const { stdout } = await run("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1",
    file,
  ]);
  const seconds = Number.parseFloat(stdout.trim());
  if (!Number.isFinite(seconds)) throw new Error(`Could not read duration of ${file}`);
  return seconds;
}

async function probeFrame(file) {
  const { stdout } = await run("ffprobe", [
    "-v", "error",
    "-select_streams", "v:0",
    "-show_entries", "stream=width,height",
    "-of", "csv=p=0",
    file,
  ]);
  const [width, height] = stdout.trim().split(",").map(Number);
  if (!width || !height) throw new Error(`Could not read frame size of ${file}`);
  return { width, height };
}

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// Single quotes: this goes inside a double-quoted style attribute.
const FONT = `-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif`;

// Same look as narrated-walkthrough's captions, scaled from its 1080p frame.
const captionHtml = (text, { width, height }) => {
  const k = height / 1080;
  return `
  <body style="margin:0;width:${width}px;height:${height}px;display:flex;align-items:flex-end;justify-content:center;font-family:${FONT}">
    <div style="margin-bottom:${Math.round(56 * k)}px;max-width:${Math.round(width * 0.78)}px;padding:${Math.round(16 * k)}px ${Math.round(30 * k)}px;border-radius:${Math.round(14 * k)}px;background:rgba(0,0,0,0.74);color:#fff;font-size:${Math.round(40 * k)}px;line-height:1.3;text-align:center">${escapeHtml(text)}</div>
  </body>`;
};

// Drawn by the browser rather than ffmpeg, because the common ffmpeg builds
// (Homebrew's included) ship without the text filters.
async function renderCaptions(browserType, marks, frame, work) {
  const browser = await browserType.launch();
  try {
    const page = await browser.newPage({ viewport: frame });
    const paths = [];
    for (const [i, mark] of marks.entries()) {
      await page.setContent(captionHtml(mark.text, frame));
      const path = join(work, `caption-${i}.png`);
      await page.screenshot({ path, omitBackground: true });
      paths.push(path);
    }
    return paths;
  } finally {
    await browser.close();
  }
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

function srt(segments, marks, clips) {
  let t = 0;
  return segments
    .map((seg, i) => {
      const cue = `${i + 1}\n${srtTime(t)} --> ${srtTime(t + Math.min(clips[i].length, seg.target))}\n${wrap(marks[i].text)}\n`;
      t += seg.target;
      return cue;
    })
    .join("\n");
}

async function synthesise({ text, voice, model, instructions, apiKey, outPath }) {
  const res = await fetch(`${API}/audio/speech`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, voice, instructions, input: text, response_format: "mp3" }),
  });

  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 500);
    if (res.status === 401) throw new Error(`OpenAI rejected OPENAI_API_KEY: ${detail}`);
    throw new Error(`OpenAI returned ${res.status}: ${detail}`);
  }

  await writeFile(outPath, Buffer.from(await res.arrayBuffer()));
  return outPath;
}

function buildFilterGraph(segments) {
  const parts = [];
  segments.forEach((seg, i) => {
    const freeze = Math.max(0, seg.target - seg.videoLength);
    parts.push(
      `[0:v]trim=start=${seg.start.toFixed(3)}:end=${seg.end.toFixed(3)},` +
        `setpts=PTS-STARTPTS,fps=30,` +
        `tpad=stop_mode=clone:stop_duration=${freeze.toFixed(3)}[raw${i}]`,
    );
    parts.push(`[raw${i}][${segments.length + 1 + i}:v]overlay=0:0,format=yuv420p[v${i}]`);
    parts.push(
      `[${i + 1}:a]aformat=sample_rates=44100:channel_layouts=stereo,` +
        `apad=whole_dur=${seg.target.toFixed(3)}[a${i}]`,
    );
  });

  const chain = segments.map((_, i) => `[v${i}][a${i}]`).join("");
  parts.push(`${chain}concat=n=${segments.length}:v=1:a=1[vout][aout]`);
  return parts.join(";");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY is not set.");
  if (!args.video || !args.marks || !args.out) {
    throw new Error("Usage: narrate.mjs --video <in> --marks <marks.json> --out <out.mp4>");
  }

  const voice = args.voice ?? process.env.OPENAI_TTS_VOICE ?? DEFAULT_VOICE;
  const model = args.model ?? process.env.OPENAI_TTS_MODEL ?? DEFAULT_MODEL;
  const instructions = args.instructions ?? DEFAULT_INSTRUCTIONS;

  // Resolved before any TTS call, so a missing Playwright fails before paying for speech.
  const browserType = chromium();
  const videoLength = await probeDuration(args.video);
  const frame = await probeFrame(args.video);
  const raw = JSON.parse(await readFile(args.marks, "utf8"));
  const marks = raw
    .map((m) => ({ t: Math.max(0, m.t / 1000), text: m.text }))
    .filter((m) => m.t < videoLength)
    .sort((a, b) => a.t - b.t);

  if (marks.length === 0) throw new Error("No narration marks fall inside the video.");

  // Whatever happens before the first line is setup the reviewer should not sit
  // through — logging in, navigating, waiting for the page to settle. The first
  // segment starts at the first mark, so that footage is simply never used.
  // Pinning the first mark to zero instead would stretch line one across the
  // setup and leave a long silent gap, which is what it looks like when wrong.
  if (marks[0].t > 0) {
    console.log(`Trimming ${marks[0].t.toFixed(1)}s of setup before the first line.`);
  }

  const work = await mkdtemp(join(tmpdir(), "narrate-"));
  console.log(`Voice ${voice}, model ${model}, ${marks.length} lines.`);

  const clips = [];
  for (const [i, mark] of marks.entries()) {
    const path = join(work, `line-${i}.mp3`);
    await synthesise({ text: mark.text, voice, model, instructions, apiKey, outPath: path });
    clips.push({ path, length: await probeDuration(path) });
    console.log(`  ${i + 1}/${marks.length} ${clips[i].length.toFixed(1)}s  ${mark.text.slice(0, 60)}`);
  }

  const segments = marks.map((mark, i) => {
    const start = mark.t;
    const rawEnd = i + 1 < marks.length ? marks[i + 1].t : videoLength;
    // Two narrate() calls with no action between them leave a zero-length
    // slice, and tpad has no frame to clone — it emits black. Always take at
    // least one frame. Slices are cut from the original independently, so a
    // small overlap with the next one is harmless.
    const end = Math.min(videoLength, Math.max(rawEnd, start + MIN_SLICE));
    const slice = end - start;
    return {
      start,
      end,
      videoLength: slice,
      target: Math.max(slice, clips[i].length + TAIL_SILENCE),
    };
  });

  const total = segments.reduce((sum, s) => sum + s.target, 0);
  console.log(`Video ${videoLength.toFixed(1)}s -> ${total.toFixed(1)}s with narration.`);

  const captions = await renderCaptions(browserType, marks, frame, work);

  // Input order: the recording, one narration clip per line, one caption per line.
  await run("ffmpeg", [
    "-y",
    "-i", args.video,
    ...clips.flatMap((c) => ["-i", c.path]),
    ...captions.flatMap((p) => ["-i", p]),
    "-filter_complex", buildFilterGraph(segments),
    "-map", "[vout]", "-map", "[aout]",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "23",
    "-c:a", "aac", "-b:a", "128k",
    "-movflags", "+faststart",
    args.out,
  ]);

  const { dir, name } = parse(args.out);
  const srtPath = join(dir, `${name}.srt`);
  await writeFile(srtPath, srt(segments, marks, clips));
  console.log(`Wrote ${args.out} and ${srtPath}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
