---
name: narrated-walkthrough
description: Calm, voice-led walkthrough video of any web app. Use when asked for a walkthrough, how-to, tutorial, training, onboarding, explainer, demo or product demo video, a narrated tour, or "a video showing how X works", for customers, prospects or teammates. Not for a launch film, trailer, promo, teaser, LinkedIn launch or announcement video (product-video), nor a video of a change on a branch or a pull request (narrated-pr-demo).
---

Goal: someone who has never seen the feature presses play and in about 90 seconds sees it work while a calm voice tells them why it matters. The person asking may not be an engineer. Do the technical work yourself and ask them only about the content: what to show, who it is for, and whether the script reads right.

The runner is `walkthrough.mjs`, next to this file. It has three commands:

- `login <app-url>` opens a browser window for a one-time login and saves the session.
- `probe <file>.walk.mjs` runs the steps written so far, with no voice or video, and saves what the screen shows.
- `record <file>.walk.mjs` makes the video.

The voice is generated first. Each step is then held on screen for as long as its line takes to say, so speech and picture stay in sync.

## Never show real customer data

These videos go to people outside the company. Record only in a demo workspace with made-up records, documents and names. If the only data available belongs to a real customer, stop and say so. Do not record it and plan to blur it later.

Only the script text is sent to OpenAI. The screen recording never leaves the machine. Still, keep customer names out of the narration as well.

## One-time setup

Do this once per machine, in a folder that holds every walkthrough. `~/walkthroughs` is a good default.

1. **Check the tools.** You need Node 22 or later (`node --version`) and ffmpeg (`ffmpeg -version`). On a Mac, `brew install node ffmpeg` installs both.

2. **Get the runner.** If this skill's folder is on disk, run `walkthrough.mjs` from there. If you only have the skill's URL, download the runner into the walkthroughs folder:

   ```sh
   curl -fsSL https://raw.githubusercontent.com/zarifaziz/agent-scripts/main/skills/narrated-walkthrough/walkthrough.mjs \
     -o walkthrough.mjs
   ```

   The commands below write it as `walkthrough.mjs`. Use whichever path applies.

3. **Install Playwright in the walkthroughs folder.** The runner loads Playwright from the folder you run it in, not from where the script lives.

   ```sh
   mkdir -p ~/walkthroughs && cd ~/walkthroughs
   npm init -y
   npm install playwright --registry https://registry.npmjs.org
   npx playwright install chromium
   ```

   `--registry` keeps the install working on machines whose npm points at a private registry.

4. **Save the OpenAI key.** Put `OPENAI_API_KEY=sk-...` in `~/walkthroughs/.env` and run every command with `node --env-file-if-exists=.env`. Use a key from an OpenAI account your organisation approves for this. Never put the key in a walk file or a chat message that gets shared.

5. **Log in to the app once:**

   ```sh
   node walkthrough.mjs login https://<app-url>
   ```

   Ask the user to log in in the window that opens and then close it. The session is saved to `auth/<host>.json`. That file is a live login, so it must not be shared or committed. When the session expires, the run either reports that it landed on a login page or fails on its first step, and this step needs repeating.

## Steps

1. **Agree on one flow and one audience.** Ask what the video should show, who will watch it, and which demo workspace or document to use. One feature per video. If the request covers several features, suggest one video for each. Short single-feature videos are watched to the end and are cheap to redo when the UI changes.

2. **Explore the app with `probe`.** Start a walk file with only the `url` and an empty `steps` list, and run `probe`. Read `probe.txt` (every button, link and heading with its accessible name) and look at `probe.png`. Add one or two steps, probe again, and repeat until you can reach the end of the flow. Building the steps against the real page is much faster than guessing selectors.

3. **Write the script and get it approved before recording.** Show the user the lines as a numbered list, and say who you wrote them for. The wording matters more to them than anything technical. These rules decide whether people watch to the end:

   - **60 to 120 seconds, 6 to 10 lines.** Engagement falls sharply after two minutes.
   - **Open with the outcome**, not "In this video I'll show you". Example: "You can go from a raw spreadsheet to a shared weekly report in one sitting."
   - **Say why each step matters, not which button it is.** The viewer can see the button. "You pick the document you need" beats "Click New Document".
   - **Talk to the viewer as "you"**, in plain sentences of 20 words or fewer, each under about 120 characters. A line takes about 1 second per 15 characters to say, so long lines leave the screen sitting still.
   - **Use the viewer's words, not ours.** A finance reader knows "month-end close" and "accruals". They do not know internal names for our services or features.
   - **No compliance or certification claims** the product has not earned, such as "audit-ready". Say what the product does, not what an auditor or regulator will accept.
   - **Finish on the result**, then put a call to action on the end card ("Reply and we'll set this up for your team"). The final line should not also say goodbye. Viewers leave as soon as a video starts to wrap up.

4. **Write the walk file**, for example `document-generation.walk.mjs`, in the walkthroughs folder:

   ```js
   export default {
     url: "https://app.example.com/workspaces", // where the video starts
     title: "Create a weekly report",             // title card
     subtitle: "Product walkthrough",             // optional
     end: "Reply and we'll set this up for your team.", // end card
     steps: [
       {
         say: "Every new document starts from your workspace.",
         check: ({ page }) => page.getByRole("heading", { name: "Workspaces" }),
       },
       {
         say: "You pick the type of document you need.",
         do: ({ click, page }) => click(page.getByRole("button", { name: "New Document" })),
         check: ({ page }) => page.getByRole("menuitem", { name: "Weekly report" }),
       },
       {
         say: "Give it a name and start the draft.",
         do: async ({ click, type, page }) => {
           await type(page.getByRole("textbox", { name: "Title" }), "Sales Q3");
           await click(page.getByRole("button", { name: "Generate" }));
         },
         check: ({ page }) => page.getByText("Draft ready"),
         timeout: 600, // seconds; generation is slow
       },
     ],
   };
   ```

   - `say` is spoken as the step starts, so the voice introduces what the viewer is about to see.
   - `do` gets `page` plus three helpers. `click(target)` glides a visible cursor to the target before clicking; use it rather than `locator.click()`, or the cursor jumps. `type(target, text)` clicks and types at a human pace. `pause(seconds)` waits. A target is a locator or a CSS selector.
   - `check` returns what must be visible once the step is done. The run waits for it, up to `timeout` seconds (default 15).
   - Optional top-level `voice`, `model` and `instructions` override the voice.

   **Every step needs a `check` that proves what its line just claimed.** If the line says "the draft is ready", the check waits for the draft, not for the button you clicked. A walkthrough with no checks can play a confident voice over a page that never loaded, and nobody notices until a customer does. Check the claim, not the click.

   **Long waits cut themselves.** When a step's action runs more than 3 seconds past its line (a document generating, a file uploading), the video keeps the line, jumps over the wait, and shows the result. Do not add pauses to cover a wait. Do say that it takes time ("A few minutes later, the draft is ready"), so the jump does not mislead.

5. **Record:**

   ```sh
   node --env-file-if-exists=.env walkthrough.mjs record document-generation.walk.mjs
   ```

   This writes `document-generation.mp4` and `document-generation.srt` next to the walk file. A failed check stops the run and names the step. That means the app did not do what the line says. Fix the step, or find out why the app is behaving differently. Never loosen the check so the run passes.

   Voice clips are cached in `.voice/` by their exact text and voice settings. Re-recording after fixing a step costs nothing and keeps the same takes. Changing a line regenerates only that line.

6. **Look at the video before handing it over.** You cannot listen to it, so check the picture: pull a frame from the middle of each step and look at them.

   ```sh
   ffmpeg -v error -ss 10 -i document-generation.mp4 -frames:v 1 frame-10.png
   ```

   Check that each frame shows what its caption says, that nothing on screen is real customer data, and that no error banner or loading spinner is visible. Then ask the user to watch it with sound and tell you which lines to change.

7. **Hand it over.** Give the user the mp4 path, its length and its size, which the run prints. A 90-second video is usually a few MB. Slack plays it inline. For email, upload it somewhere and send a link, because large attachments get blocked. Mention the `.srt` for anywhere that takes separate captions. Captions are already burned into the video, since most people first watch with the sound off.

8. **Keep the walk file.** It is the source of the video. When the feature's UI changes, `record` the same file again to get a current video instead of starting over. Delete `probe.png` and `probe.txt` once you are done.

## What the video contains

A 2.5-second title card, then the steps with the cursor and captions, then a 3-second end card showing the `end` text and the recording month. Both cards say "Narrated by an AI voice". OpenAI's usage policy requires telling viewers the voice is AI-generated, and the EU AI Act requires it for audio that could pass as a person. Do not remove that label.

The video is 1920x1080 at 30 fps, H.264 and AAC, with loudness evened out across lines. Captions and cards are drawn by the browser rather than ffmpeg, because common ffmpeg builds, Homebrew's included, have no text filters.

## Voice

Defaults are model `gpt-4o-mini-tts-2025-12-15` and voice `marin`, with instructions for a calm, warm presenter. The model is pinned to a snapshot because a silent model upgrade would change the voice partway through a library of videos. `cedar` is the other voice OpenAI recommends. Set `voice` or `instructions` in the walk file to change them.

Each line is a separate call. Lines can sound slightly different from each other, because OpenAI offers no way to fix the speaker between calls. Keeping the instructions identical helps. If one line sounds off, edit its wording slightly to get a new take, since the cache keys on the exact text.

Cost is about 3 cents for a two-minute video. OpenAI does not train on API audio. It keeps requests for 30 days for abuse monitoring.
