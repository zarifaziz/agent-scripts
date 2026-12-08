---
name: narrated-pr-demo
description: Record a Playwright video of a frontend change, narrate and caption it with OpenAI text-to-speech, and attach the narrated mp4 to the pull request so reviewers can watch the feature work while the agent talks them through it. Use when asked for a video on a pull request, a PR demo, a demo of a change on a branch, or "show the reviewer it works". Not for a walkthrough or product demo video (narrated-walkthrough), nor a launch film or feature video (product-video).
---

Goal: a reviewer opens the PR, presses play, and in under two minutes sees the feature work while a voice explains what changed and why. The video is evidence, not decoration: every narration line is backed by an assertion, so a recording only exists if the flow genuinely works.

Requires `OPENAI_API_KEY` in the environment, `ffmpeg`, and `gh` 2.99 or later (for `--attach`).

## What you record against

These videos go on PRs. On a private repo, ordinary local or dev test data is fine: record against whatever record or document makes the flow clearest, and say which one you used. On a public repo, the video is public too, so record only made-up data.

If the repo's e2e suite has fixtures that create a disposable test record, reach for one when the flow needs a clean slate.

## Steps

1. **Read the diff and pick one flow.** `git diff main...HEAD` in the frontend repo. Choose the single user-visible path the change affects. One flow per video. If the diff touches several unrelated areas, ask which one to record rather than making a long video nobody watches.

2. **Sort out login first.** If the repo's e2e suite logs in through saved storage states, refresh them with its own setup script before recording; a run that dies in global setup produces no video at all. The demo config below drops the base config's global setup and storage state, so the demo spec logs in itself unless you put them back.

3. **Install the recording harness** in the target repo, if it is not already there:

   - Copy `templates/narrate-fixture.ts` to `e2e/fixtures/narrate.fixture.ts`.
   - Copy `templates/playwright.demo.config.ts` to `e2e/playwright.demo.config.ts`. Its `../playwright.config` import assumes the base config sits at the repo root and the demo config one folder down; change the import and `testDir` if the repo's layout differs.

   The demo config always records video at a fixed 1280x720 frame, with one worker and no retries, so base settings such as `viewport: null` (the frame would be whatever the recording machine's screen is) or `video: "on-first-retry"` (a passing run would produce no video) cannot ruin the recording. Both files are throwaway unless the repo wants to keep them. Say which you added so they can be removed or committed deliberately.

4. **Write the demo spec** as `<flow>.demo.ts` next to the existing specs for that part of the app, importing `test` from the narrate fixture.

   Reuse the repo's e2e harness rather than writing raw selectors: if it has page objects or a shared selectors file, use them. A demo spec that duplicates selector logic will rot the moment the real specs are updated. Follow the repo's e2e conventions too (read its CLAUDE.md or AGENTS.md); if they require selectors as named constants, the demo spec does the same.

   Interleave `narrate()` calls with the actions they describe:

   ```ts
   const SELECTORS = {
     sectionTitle: 'input[aria-label="Section title"]',
     approve: 'button:text-is("Approve")',
   };

   test("reviewer walkthrough: approving a plan", async ({ page, narrate }) => {
     await narrate("This PR makes an approved plan read-only.");
     await page.goto("/projects/demo/plan");

     await narrate("Before approval the section titles are still editable.");
     await page.locator(SELECTORS.sectionTitle).fill("Efficacy");

     await narrate("After approving, the same fields render as plain text.");
     await page.locator(SELECTORS.approve).click();
     await expect(page.locator(SELECTORS.sectionTitle)).toBeHidden();
   });
   ```

   Write a throwaway probe spec first that clicks toward the target and prints the accessible names it finds at each stage. Guessing selectors and then narrating them wastes far more time than one probe run.

   **Every `narrate()` line needs an assertion proving what it just claimed.** This is the rule that keeps the video honest. Without it a green run means only that the selectors resolved: one early demo passed while clicking a row *behind* a modal, so the voice described a detail view that never opened, and nothing failed. Say "opening one shows its detail view", then assert the detail view is visible:

   ```ts
   await narrate("Opening one shows its detail view, where each permission is set separately.");
   await modal.locator(SELECTORS.integrationCard("Calendar")).first().click();
   await expect(modal.locator(':text-is("Permissions")')).toBeVisible();
   ```

   Assert the *claim*, not the click. For a filter, assert the row it should drop is now hidden and one that survives is still visible. The assertions double as the waits, so drop any `waitForTimeout` they replace.

   Narration rules, these decide whether the video is watchable:

   - Speak to a reviewer who has read the title and nothing else. Say what changed and why, not what is on screen.
   - One sentence per mark, and keep it under about 120 characters. The voice speaks at roughly 15 characters a second, so an 87-character line takes six seconds — far longer than the UI takes to respond. Long lines are what leave the video frozen on a still frame.
   - Call `narrate()` immediately **before** the action it describes, so the voice sets up what the reviewer is about to see.
   - Six to ten marks total. More than that and it stops being a demo.
   - Place the **first** call after login and the first page has settled. Everything before it is cut from the video, so putting it earlier means the reviewer watches a login screen.

   The fixture draws a cursor into the page, so clicks are visible. Playwright's own recording has no pointer, and without one the UI appears to change on its own. The dot jumps to each target rather than gliding, because that is what Playwright's mouse actually does; the ripple on press is what reads as a click.

5. **Record.** `npx playwright test --config e2e/playwright.demo.config.ts`. The run prints the video path and the marks path. A failing spec means the feature does not work — fix that first, do not narrate around it.

6. **Narrate and mux:**

   ```sh
   node ~/.agents/skills/narrated-pr-demo/narrate.mjs \
     --video demo-output/<test-dir>/video.webm \
     --marks demo-output/<test-dir>/marks.json \
     --out demo.mp4
   ```

   The script freezes the last frame of any segment whose narration outruns it, so every line lands on the UI state it describes. It prints the original and final durations. If the final is much longer than the original, the narration is too wordy — cut it and re-run rather than shipping a video that sits on a still frame.

   Each line is also burned in as a caption over its part of the video, and written to `demo.srt` next to the mp4, because most people first watch with the sound off. The captions are drawn by the browser, so run the script from the repo you recorded in: it uses that repo's Playwright.

   Everything recorded before the first `narrate()` call is cut, so logging in and waiting for the page never reaches the reviewer. That is why the first call belongs after the page has settled, not at the top of the test.

7. **Watch it before attaching.** `open demo.mp4`. Check the voice and the caption match what is on screen, the caption does not cover the thing it describes, and the last line is not cut off.

8. **Attach to the PR:** if the branch has no PR yet, open one first.

   ```sh
   gh pr comment <number> --body "Walkthrough of this change:" --attach demo.mp4
   ```

   Alt text is not supported on video, so put the context in `--body`.

9. **Once the video is on the PR, ask whether to delete what the recording needed.** Do not leave it lying around and do not silently delete it either — GitHub now hosts the video, so the local copy is redundant, but the harness may be worth keeping. List what exists and let the user choose:

   - `demo.mp4` and `demo.srt` — redundant the moment the comment posts.
   - `e2e/fixtures/narrate.fixture.ts` and `e2e/playwright.demo.config.ts` — throwaway unless the repo wants a standing recording setup. Committing them means the next demo needs no install; deleting them keeps the PR diff clean.
   - the `*.demo.ts` spec — same choice, and it is the part most likely to rot, because it is not run by CI.
   - `e2e/demo-output/` — always delete; it holds the raw webm and marks.

   Restore anything the recording changed to make the flow reachable, and say so explicitly rather than assuming the user remembers:

   - rows seeded into a local database, and any row whose state you flipped to stage a case (a feature flag turned off, a record forced into a status).
   - `.env` values repointed at a different API port.
   - servers you started. Leave anything that was already running alone — another agent or the user may own it.

   A demo that leaves a modified `.env` and a stray seeded row behind costs the next person more time than the video saved the reviewer.

## Voice and model

Defaults are voice `cedar` and model `gpt-4o-mini-tts-2025-12-15`, with instructions for a calm, warm presenter. Override with `--voice` / `--model` / `--instructions` or `OPENAI_TTS_VOICE` / `OPENAI_TTS_MODEL`. `marin` is a female voice; `cedar` is male.
