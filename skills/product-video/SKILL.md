---
name: product-video
description: "Music-led launch film of a web app feature, recorded from the real app and cut to the beat; it can be voiced. Use when asked for a launch video, a trailer, a feature video, a promo or teaser, a LinkedIn video, or a hype or announcement video. Not for a walkthrough, how-to, tutorial or product demo video (narrated-walkthrough), nor a video of a change on a branch or a pull request (narrated-pr-demo). A request that fits both this and narrated-walkthrough (a LinkedIn demo, a feature walkthrough) goes by its job: announcing the feature is this skill, teaching someone to use it is narrated-walkthrough; if the job is unclear, a launch, LinkedIn, promo or teaser comes here and the rest go to narrated-walkthrough. Needs Claude Code on a Mac, with Homebrew, Node, ffmpeg and python3."
---

A product video is **proof**: the viewer watches the real app do the new thing, end to end, in about 60 to 75
seconds. Every product pixel comes from a recording of the app. Short on-screen lines and music carry it; a voice is
optional. You write three things per film: `SCRIPT.md`, the scene files and `timeline.mjs`. The studio (`studio/`)
records from the scene files and renders from `timeline.mjs`. You never edit the studio during a film. If it fails in a
way these files cannot fix, stop and tell the user what failed; a change to the look is a change to `studio/look.json`.

Talk to the user in film words: shot, music, on-screen text, recording, the moment the music lifts. The studio's terms
(take, bed, gate, beat, chain) stay in the files.

The worked example is a made-up scheduled-reports film in `example/` (script and scenes); the studio's fixture film,
`studio/test/fixture/timeline.mjs`, is a timeline with every shot type.

## The film folder

Every film lives in its own folder under `~/walkthroughs/` (or under the folder `WALKTHROUGHS` names, if the user
set it; read that path wherever this skill says `~/walkthroughs`), outside every repo:

```
SCRIPT.md  timeline.mjs  NOTES.md  REVIEW.md
scenes/<scene>.scene.mjs
rec/<scene>/        frames.mp4, frames.json, events.json, restore.json (one folder per take)
kit/music.wav  kit/grid.json  kit/logos/
out/film-16x9.mp4  out/film-16x9/   (and the same for 1x1, for a LinkedIn film)
```

Each take is kept as one video, about 5 MB a minute, so a film's takes come to tens of MB (nine takes, re-takes
included, come to about 35 MB). A render decodes the frames it shows into the system's temporary folder, about
0.6 GB for a 75-second film, and deletes them when it ends, a failed or stopped render included.

**Resume.** When the folder already exists, read `NOTES.md` and the files on disk, then start at the first step whose
done-when is not met.

**NOTES.md.** Whenever a command fails, a step is retried, or you ask the user a question, add one line: step, what
happened, what unblocked it. Example:
`footage | record settings: check "Workspace settings" timed out twice | the page opens from the avatar menu, not the sidebar`

## Running commands

Every command is in the Commands section below, written out in full. Run each as its own Bash call, exactly as
written with the paths filled in: one command per call, nothing in front of it, nothing chained after it. Setup has
allowed exactly these forms, so they run without asking the user. It also allows `ffmpeg` and `ffprobe` with any
arguments, reading and writing in `~/walkthroughs/`, and reading the skill folder. Anything else asks the user,
including an edit to the skill and a write to a film folder outside `~/walkthroughs/`. Run `login`, `record`, `probe`
and every `render` in the background: `login` waits for the user, and a 75-second film takes about 3 minutes to
render per format.

## Steps

0. **Set up.** Run `setup.sh --check`. When it does not print `ready`, open [phases/setup.md](phases/setup.md).
   Done when `setup.sh --check` prints `ready`.

1. **Brief.** Ask, in one message:
   - the feature, and the name viewers know it by;
   - who will watch: an internal channel or public LinkedIn (a LinkedIn film is also made square, 1:1, for the feed);
   - the flows to show (one feature per film: for several, suggest one film each);
   - the address the user opens the app at (copied from the browser);
   - the organisation to record in: a demo or test org with made-up data, for every film. Never a customer's
     organisation, on any site;
   - whether the user is an org admin there. A flow that changes org settings needs one: without, drop those
     shots from the flows or replace them with what a member sees, or ask who can record them;
   - whether to add a voice.

   Once the user confirms it, make the film folder, `~/walkthroughs/<feature>-<audience>/`, and write the brief at
   the top of its `SCRIPT.md` in the example's shape, with `Confirmed: <date>`. For a voiced film, get the key in
   place with [phases/setup.md](phases/setup.md) (Voice key). Done when `SCRIPT.md` opens with the brief, its
   `Confirmed:` line and a `Voice key:` line (`present`, or `not needed` for a silent film).

2. **Script.** Open [phases/script.md](phases/script.md), probe each flow, and write the rest of `SCRIPT.md`. Done
   when the user approves it and `SCRIPT.md` ends with `Approved: <date>`.

3. **Footage.** Open [phases/footage.md](phases/footage.md). Record one scene file per scene, or import the user's
   screen recording and mark its key moments. Done when every scene in `SCRIPT.md` has frames and an `events.json`
   holding every mark and note its scene file names (for a screen recording: each key moment has its `moment-n`, or
   a `NOTES.md` line saying that moment frames the full screen), every recorded
   take's `restore.json` reads `"restored": true`, and, for a public film, `NOTES.md` has a line per take saying its
   screen was read for real names.

4. **Studio.** Open [phases/studio.md](phases/studio.md): pick a track, build the bed, write `timeline.mjs`, then pass
   the gates in order. Done when every gate passes for each of the film's formats and the latest round in `REVIEW.md`
   scores 8 or more on all six criteria.

5. **Hand over.** Tell the user the path, length and size of each mp4 (and, for a voiced film, the `.srt` captions
   beside each), the track, the scores, what the critique fixed, what you would still change, the disk the film
   folder uses, and what `NOTES.md` holds. You can see the film but not hear it, so ask the user to watch with sound
   and give each note as the problem plus the result they want ("the switch is too small, I want to see it flip").
   A text or timing note is a re-render; a new action in the app is a re-take of that scene only. Done when the user
   has the hand-over and every note they gave is applied or recorded in `NOTES.md` as declined.

## Commands

`<film>` is the film folder, e.g. `~/walkthroughs/scheduled-reports-internal`. `<format>` is `16:9` or `1:1`; the files for
each are named `16x9` and `1x1`. The film's formats are 16:9, plus 1:1 when the brief's audience is public LinkedIn.

Set up (step 0):

```
${CLAUDE_SKILL_DIR}/studio/setup.sh --skill-dir ${CLAUDE_SKILL_DIR}
${CLAUDE_SKILL_DIR}/studio/setup.sh --skill-dir ${CLAUDE_SKILL_DIR} --check
```

Key check (step 1, a voiced film):

```
grep -c '^OPENAI_API_KEY=.' ~/walkthroughs/.env
```

Probe (step 2) and footage (step 3):

```
node ${CLAUDE_SKILL_DIR}/studio/record.mjs login <app url>
node ${CLAUDE_SKILL_DIR}/studio/record.mjs <film> probe <scene>
node ${CLAUDE_SKILL_DIR}/studio/record.mjs <film> record <scene>
node ${CLAUDE_SKILL_DIR}/studio/record.mjs <film> record <scene> --replace
node ${CLAUDE_SKILL_DIR}/studio/record.mjs <film> record <scene> --out <dir>
node ${CLAUDE_SKILL_DIR}/studio/record.mjs <film> restore <scene> --out <dir>
node ${CLAUDE_SKILL_DIR}/studio/import.mjs <film> <recording.mov> --take <scene>
node ${CLAUDE_SKILL_DIR}/studio/import.mjs <film> <recording.mov> --take <scene> --replace
# one frame a second of an imported take (not a recorded one: its video frames are not evenly timed)
ffmpeg -v error -i <film>/rec/<scene>/frames.mp4 -vf fps=1,scale=1280:-2 -q:v 3 <film>/rec/<scene>/second_%03d.jpg
# every 15th frame of a recorded take, each named by its index i in frames.json
ffmpeg -v error -i <film>/rec/<scene>/frames.mp4 -vf "select='not(mod(n,15))',scale=1280:-2" -fps_mode passthrough -frame_pts 1 -q:v 3 <film>/rec/<scene>/frame_%d.jpg
${CLAUDE_SKILL_DIR}/studio/.venv/bin/python ${CLAUDE_SKILL_DIR}/studio/regions.py <film>/rec/<scene> --moments <s,s,s>
node ${CLAUDE_SKILL_DIR}/studio/record.mjs <film> pack <scene> --out <dir>
```

Studio (step 4), in gate order. Run every render and check once for each of the film's formats:

```
${CLAUDE_SKILL_DIR}/studio/.venv/bin/python ${CLAUDE_SKILL_DIR}/studio/build_music.py --film <film> --track <id> --bars <n> --drop-bar <bar>
node ${CLAUDE_SKILL_DIR}/studio/voice.mjs <film>
node ${CLAUDE_SKILL_DIR}/studio/validate.mjs <film>
node ${CLAUDE_SKILL_DIR}/studio/render.mjs --film <film> --format <format> --stills bars --twice
node ${CLAUDE_SKILL_DIR}/studio/render.mjs --film <film> --format <format>
${CLAUDE_SKILL_DIR}/studio/.venv/bin/python ${CLAUDE_SKILL_DIR}/studio/checks.py <film> --format <format>
node ${CLAUDE_SKILL_DIR}/studio/render.mjs --film <film> --format <format> --from <s> --to <s> --out <film>/out/part.mp4
```

`voice.mjs` runs only for a film with a voice.
