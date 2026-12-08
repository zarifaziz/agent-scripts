// Builds the fixture film folder: a synthetic take of a small app (drawn in Chromium,
// screenshotted at device scale 2 like a real take), a 120 BPM grid, a music bed, logos
// and the fixture timeline. Nothing here is committed except this file and fixture/.
//
//   node test/fixture.mjs <dir>
import { mkdir, writeFile, copyFile, readdir } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '../playwright.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const STUDIO = dirname(HERE);

export const GRID = { bpm: 120, beat: 0.5, bar: 2, bars: 6, duration: 12, drop_bar: 4, drop: 8, seams: [], source_offset: 0 };
const FPS = 10, LENGTH = 8;
const MARK_TIMES = { list: 4.5, 'tile-mail': 1.0, 'mail-switch': 1.0, 'tile-files': 4.5, 'files-switch': 4.5, answer: 6.0 };

// The app at source second t: the Mail switch is off from 2.5 to 4.5 s, the Files switch
// from 5.0 s, and the answer lands at 6.0 s. The cursor drifts across the list.
const APP = (fonts) => `<!doctype html><html><head><style>
@font-face { font-family: Inter; src: url(${fonts}/Inter.ttf); font-weight: 100 900; }
body { margin: 0; width: 1600px; height: 1000px; background: #F2F2F4; font-family: Inter; color: #1D1D22; position: relative; overflow: hidden; }
.bar { position: absolute; left: 0; top: 0; width: 1600px; height: 64px; background: #fff; border-bottom: 1px solid #E2E2E6; }
.bar b { position: absolute; left: 32px; top: 18px; font-size: 22px; }
#list { position: absolute; left: 240px; top: 120px; width: 960px; height: 640px; background: #fff; border-radius: 14px; }
#list h1 { margin: 0; position: absolute; left: 40px; top: 30px; font-size: 32px; font-weight: 600; }
.row { position: absolute; left: 40px; width: 880px; height: 100px; border-top: 1px solid #ECECF0; }
.icon { position: absolute; left: 0; top: 26px; width: 48px; height: 48px; border-radius: 12px; }
.name { position: absolute; left: 70px; top: 22px; font-size: 26px; font-weight: 600; }
.tools { position: absolute; left: 70px; top: 58px; font-size: 18px; color: #77777F; }
.switch { position: absolute; left: 820px; top: 34px; width: 56px; height: 32px; border-radius: 16px; background: #3B6CF6; }
.switch i { position: absolute; top: 4px; left: 28px; width: 24px; height: 24px; border-radius: 12px; background: #fff; }
.switch.off { background: #C9C9D0; } .switch.off i { left: 4px; }
#chat { position: absolute; left: 1240px; top: 120px; width: 340px; height: 840px; background: #fff; border-radius: 14px; }
.q { position: absolute; right: 20px; top: 30px; width: 240px; padding: 14px 16px; background: #EEF2FF; border-radius: 12px; font-size: 17px; }
#answer { position: absolute; left: 20px; top: 170px; width: 300px; font-size: 18px; line-height: 1.45; }
#answer p { margin: 0 0 12px; } #answer em { color: #3B6CF6; font-style: normal; font-weight: 600; }
.input { position: absolute; left: 20px; bottom: 20px; width: 278px; height: 56px; border: 1px solid #D6D6DC; border-radius: 12px; padding: 0 20px; line-height: 56px; color: #9A9AA2; font-size: 17px; }
#cursor { position: absolute; width: 18px; height: 18px; border-radius: 9px; background: #1D1D22; border: 3px solid #fff; }
</style></head><body>
<div class="bar"><b>Acme</b></div>
<div id="list"><h1>Integrations</h1>
  <div class="row" id="tile-mail" style="top: 110px"><div class="icon" style="background:#7A4CF0"></div><div class="name">Mail</div><div class="tools">12 tools</div><div class="switch" id="mail-switch"><i></i></div></div>
  <div class="row" id="tile-files" style="top: 230px"><div class="icon" style="background:#2B7FF0"></div><div class="name">Files</div><div class="tools">8 tools</div><div class="switch" id="files-switch"><i></i></div></div>
  <div class="row" style="top: 350px"><div class="icon" style="background:#E8A33D"></div><div class="name">Mail</div><div class="tools">5 tools</div><div class="switch"><i></i></div></div>
  <div class="row" style="top: 470px"><div class="icon" style="background:#2BA36B"></div><div class="name">Files</div><div class="tools">9 tools</div><div class="switch off"><i></i></div></div>
</div>
<div id="chat"><div class="q">What changed in my files this week?</div>
  <div id="answer"><p>Three files changed this week.</p><p><em>Plan.docx</em> has new dates for the second phase.</p><p><em>Budget.xlsx</em> moved two lines to next quarter.</p><p><em>Notes.md</em> adds the review owners.</p></div>
  <div class="input">Ask anything…</div></div>
<div id="cursor"></div>
<script>
window.set = (t) => {
  document.getElementById('mail-switch').classList.toggle('off', t >= 2.5 && t < 4.5);
  document.getElementById('files-switch').classList.toggle('off', t >= 5.0);
  document.getElementById('answer').style.visibility = t >= 6.0 ? 'visible' : 'hidden';
  const c = document.getElementById('cursor');
  c.style.left = (700 + 60 * t) + 'px'; c.style.top = (300 + 30 * t) + 'px';
};
</script></body></html>`;

async function drawTake(dir) {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'app.html'), APP(pathToFileURL(join(STUDIO, 'fonts')).href));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
  await page.goto(pathToFileURL(join(dir, 'app.html')).href);
  await page.evaluate(() => document.fonts.ready);
  const frames = [];
  for (let i = 0; i < FPS * LENGTH; i++) {
    const t = i / FPS, file = `f_${String(i + 1).padStart(6, '0')}.jpg`;
    await page.evaluate((t) => window.set(t), t);
    await page.screenshot({ path: join(dir, file), type: 'jpeg', quality: 90 });
    frames.push({ file, t });
  }
  await page.evaluate(() => window.set(6.5));
  const box = (sel) => page.evaluate((sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  }, sel);
  const marks = {};
  for (const [name, sel] of [['list', '#list'], ['tile-mail', '#tile-mail'], ['mail-switch', '#mail-switch'],
    ['tile-files', '#tile-files'], ['files-switch', '#files-switch'], ['answer', '#answer']]) {
    marks[name] = { t: MARK_TIMES[name], ...(await box(sel)) };
  }
  await browser.close();
  const viewport = { width: 1600, height: 1000 };
  await writeFile(join(dir, 'frames.json'), JSON.stringify({ count: frames.length, duration: LENGTH - 1 / FPS, viewport, frames }));
  await writeFile(join(dir, 'events.json'), JSON.stringify({ scene: 'app', viewport, frameScale: 2, events: [], marks }, null, 1));
}

function music(file) {
  // A 220 Hz tone that swells on every beat: steady loudness, so -14 LUFS is reachable.
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i',
    `aevalsrc='0.3*sin(2*PI*220*t)*(0.6+0.4*exp(-8*mod(t\\,0.5)))':s=48000:d=${GRID.duration}`, '-ac', '2', file]);
  if (r.status !== 0) throw new Error(`ffmpeg could not make the music bed: ${r.stderr}`);
}

export async function makeFixture(dir) {
  dir = resolve(dir);
  await mkdir(join(dir, 'kit', 'logos'), { recursive: true });
  await writeFile(join(dir, 'kit', 'grid.json'), JSON.stringify(GRID, null, 1));
  music(join(dir, 'kit', 'music.wav'));
  for (const f of await readdir(join(HERE, 'fixture', 'logos'))) await copyFile(join(HERE, 'fixture', 'logos', f), join(dir, 'kit', 'logos', f));
  await copyFile(join(HERE, 'fixture', 'timeline.mjs'), join(dir, 'timeline.mjs'));
  await drawTake(join(dir, 'rec', 'app'));
  return dir;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) { console.error('usage: node test/fixture.mjs <dir>'); process.exit(1); }
  console.log(`fixture film in ${await makeFixture(process.argv[2])}`);
}
