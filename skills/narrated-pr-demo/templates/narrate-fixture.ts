import { writeFile } from "node:fs/promises";
import { test as base } from "@playwright/test";

/**
 * Draws a cursor into the page. Playwright's recorded video has no pointer of
 * its own, so without this a demo shows things changing with nothing visibly
 * causing them. Playwright does dispatch real mouse events, so an overlay that
 * follows them is accurate rather than staged.
 *
 * The dot jumps rather than glides, because Playwright moves the mouse straight
 * to its target instead of tracing a path. The ripple on press is what actually
 * reads as a click.
 */
const CURSOR_OVERLAY = () => {
  const install = () => {
    const dot = document.createElement("div");
    dot.style.cssText = [
      "position:fixed",
      "left:0",
      "top:0",
      "z-index:2147483647",
      "width:20px",
      "height:20px",
      "margin:-10px 0 0 -10px",
      "border-radius:50%",
      "background:rgba(255,64,64,0.45)",
      "border:2px solid rgba(255,255,255,0.95)",
      "box-shadow:0 0 0 1px rgba(0,0,0,0.25)",
      "pointer-events:none",
      "transition:transform 90ms ease-out",
    ].join(";");
    document.body.appendChild(dot);

    addEventListener(
      "mousemove",
      (e) => {
        dot.style.left = `${e.clientX}px`;
        dot.style.top = `${e.clientY}px`;
      },
      true,
    );

    addEventListener("mousedown", () => (dot.style.transform = "scale(2.1)"), true);
    addEventListener("mouseup", () => (dot.style.transform = "scale(1)"), true);
  };

  if (document.body) install();
  else addEventListener("DOMContentLoaded", install);
};

/**
 * Adds `narrate(line)` to a spec. Each call stamps the current moment against
 * the video timeline and stores the line; after the test the marks are written
 * next to the video for narrate.mjs to voice.
 *
 * Timestamps are taken relative to fixture setup rather than the video's own
 * clock, which Playwright does not expose. The gap between context creation and
 * fixture setup is a few milliseconds, well under a spoken line.
 */
export const test = base.extend<{ narrate: (line: string) => Promise<void> }>({
  narrate: async ({ page }, use, testInfo) => {
    await page.addInitScript(CURSOR_OVERLAY);

    const marks: Array<{ t: number; text: string }> = [];
    const started = Date.now();

    await use(async (line) => {
      marks.push({ t: Date.now() - started, text: line });
    });

    // Written to disk, not just attached: an attachment passed as `body` lives
    // in the HTML report only, and narrate.mjs needs a real file to read.
    const marksPath = testInfo.outputPath("marks.json");
    await writeFile(marksPath, JSON.stringify(marks, null, 2));
    await testInfo.attach("marks.json", { path: marksPath });

    const video = await page.video()?.path();
    console.log(`\nnarration marks: ${marksPath}\nvideo: ${video}\n`);
  },
});

export { expect } from "@playwright/test";
