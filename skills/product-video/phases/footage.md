# Footage

The film's product pixels come from takes: frames of the real app, recorded by `record` from a scene file, or cut from
the user's own screen recording by `import`. The commands are in SKILL.md's Commands section; this page says how to
use them.

## Before the first take

- **Log in once per app.** `record login` opens a browser window: ask the user to log in there and close it. The login
  is saved in `~/walkthroughs/auth/`, a live session that stays there only. When it expires, a take stops
  with "the saved login for <host> has expired": run `login` again.
- **Record only in the brief's demo or test org**: a take flips the org's settings and puts its content in the
  film. If there is no such org, stop and say so.
- **Shared environments.** On a shared environment (dev, staging or production), a scene that changes an org
  setting changes it for every user of that org while the probe or take runs. Tell the user which settings and for
  how long before the first probe.
- **A local stack** is where to record when the brief's site is one (a feature that is only on branches so far).
  Before the first probe, whoever runs the stack makes sure it has the demo data and the login the flow needs.

## Scene files

One file per scene: `scenes/<scene>.scene.mjs`. Start from the example's
[settings.scene.mjs](../example/scenes/settings.scene.mjs) (a workspace switch off and on, with restore) and
[ask.scene.mjs](../example/scenes/ask.scene.mjs) (a chat request with an approval).

```js
export default {
  url: 'https://<the app address from the brief>/home',   // where every take starts
  scale: 3,                               // device scale: 2, or 3 for small controls far from their labels
  before: async ({ page }) => { … },      // optional: get to the page the take starts on
  steps: [ { say, do, check, mark, timeout }, … ],
  restore: { '<setting name>': { open, read, set }, … },
};
```

- **`before`** runs on every arrival at `url`, unrecorded: before the settings are read, before each one is put back,
  and before the take. Use it to reach the starting page: pick the brief's organisation or workspace, open a
  document. Change settings in `steps`,
  so `restore` reads them before they change.
- **A step** has `do` (the action), `check` (a plain, not async, function returning a locator for what must then be
  visible; the take waits up to `timeout` seconds, default 15), and `mark` (named boxes the camera can frame later,
  e.g. `'reports-switch'`). `say` is a note for the script; it is stored with its time, never spoken.
- **A check proves the step happened**: wait for the result ("Saved"), not the button that was clicked. When a check
  fails, fix the step or find out why the app differs; never loosen the check so the take passes.
- **A chat scene starts with `newChat()`** (or the app's own control for a new chat) as its first step, so old history neither shows nor steers the model.
- **Answers are written by the model and differ from run to run**: an option's wording, whether an offer shows at
  all. Checks and clicks on an answer match its meaning (`getByText(/every monday/i)`, `getByText(/9:00/)`),
  never one run's exact words, and a take whose answer misses what the script needs is re-taken. When probes show it
  in fewer than half the runs, tell the user and offer a change to the request: the script is theirs.
- **A control that opens a new browser tab** takes the flow out of the take, which records one tab. Find the tab's
  address with a probe step that clicks the control and throws it:
  `const [tab] = await Promise.all([page.context().waitForEvent('page'), click(target)]); throw new Error(tab.url());`.
  The take then goes there in the same tab with `page.goto`, a cut in the film.
- **A helper that does not fit the app** (it times out, or finds nothing) is replaced in that scene by `click` and
  `type` on the app's own controls from `probe.txt`. Add a `NOTES.md` line naming the helper and the control.
- **`restore`** names every setting the scene changes. `open` gets to it, `read` returns its value, and `set(value)`
  puts it back. `read` returns something plain (`true`, `'Needs approval'`): a take whose read returns nothing stops
  before it starts. More in Restore, below.

Helpers given to `do`, `check`, `mark`, `before` and `restore`:

| Helper | What it does |
|---|---|
| `click(target, name)` | glides a visible cursor to the target and clicks it |
| `type(target, text, name)` | clicks, then types at a person's pace |
| `hover(target, seconds, name)` | moves the cursor there and rests |
| `pause(seconds)` | waits |
| `note(name)` | records a named moment, e.g. `'sent'` |
| `toggle(name, switch, on)` | clicks a switch's track, then the switch itself if that did not flip it, and fails if it is still not `on` |
| `glide(x, y, ms)` | moves the cursor to `x, y` (CSS px) over `ms` (default 650) without clicking, e.g. off an answer |
| `newChat()` | starts a fresh chat with a button named "New chat" or "Start new chat" (and confirms it if the app asks), so old history does not show; with no such button it stops and says so |
| `waitForAnswer({ approve, timeout })` | waits until the answer stops changing; clicks buttons whose names match `approve` (e.g. `/^Allow .* once$/`, `/^Save:/`, `/^Confirm/`); notes `generating`, `approval-1-visible` (an approval card, whatever its title), `plan-1-visible` (any other match), `answer-done`, and marks each approval card as `approval-1`, `approval-2` …; stops, naming the card's buttons, when an approval card waits and no pattern matches |
| `markAnswer(name, { message, chips })` | marks each block of the newest answer, `answer-0`, `answer-1` …, and `answer-chips` when it has tool chips. `message` is a CSS selector or locator that finds each answer in the chat; `chips`, optional, is a CSS selector for the tool chips inside one answer. Find both with the browser's inspector or a probe |

## Probe, then record

1. **Probe.** Write the scene's first step or two and run `probe`. It runs the steps without recording and writes
   `probe/<scene>/probe.txt` (every button, link and heading with its accessible name) and `probe.png`. Add steps
   from what `probe.txt` names and probe again, until the flow reaches its end. A probe changes settings like a take,
   and puts them back the same way.
2. **Record.** `record` reads every `restore` setting into `rec/<scene>/restore.json`, records the take, then sets
   each one back and re-reads it. Last, it packs the take's frames into one video, `frames.mp4` (under a minute for
   a long take); `frames.json` keeps each frame's time. If packing fails, `record` exits with an error, but the take
   is complete and still works from its JPEGs: run `pack` on it again. A take that fails or is stopped (Ctrl-C)
   still puts everything back. A take that was killed outright is put back by the next `record` of any scene, or by
   `restore`.
3. **Look through a recorded take** with the every-15th-frame `ffmpeg` command in SKILL.md's Commands. It writes
   `frame_<i>.jpg` into the take folder, `i` being the frame's place in `frames.mp4`; search `frames.json` for
   `"i":<i>}` to read its `t`, the seconds into the take that a timeline's `src` uses. The one-frame-a-second
   command fits imported takes only: a recorded take gets a frame only when the screen changes.
4. **When a setting would not go back**, the error names it: put it back by hand, or fix the scene's `restore`
   entry, then run the `restore` command from SKILL.md. Re-take a scene with `--replace`, or with `--out rec2` to keep
   the old take beside it.

## Restore

- **A list** (a document's attachments): `read` returns the whole list's names, sorted, as one value, and `set`
  removes each name the saved value does not have, one copy at a time, so a duplicate name counts. A `read` that
  leaves the film's own item out always matches the saved value, so `set` never runs.
- **A change the screen does not show.** Some actions change a second place before the visible step: attaching a
  file in the chat may already save a copy into the workspace's files. In the first full probe, read every list the flow
  could touch before and after; each one that changed gets its own `restore` entry.
- **Probes from before `restore` was written** left their changes behind. Before the first take, clear them with a
  one-off scene whose steps remove them and whose check shows them gone: run `probe` on it, delete its file, and
  add a `NOTES.md` line. Without such a scene, ask the user to clear them by hand.

## Side effects of a take

- A scene that writes leaves a new copy every take, sometimes before the step that shows it (Restore, above). A copy
  `restore` can remove gets an entry there. For one it cannot (a document saved to cloud storage, an email
  sent), keep takes few, and tell the user how many copies to delete.
- Before a take switches something off and on, check in a probe that nothing is lost on the way (a stored sign-in, a
  saved choice). A scene that flips a switch flips it back in the same take.

## Real names (public films)

Before keeping a take for a public film, read every answer, file name and chip on screen. A real person's name, a
customer, or an internal plan means a re-take or a framing that keeps it out. A file summary once ended by naming a
reviewer from a comment inside the file.

## The user's own screen recording

When the flow cannot be driven (another app, a setup only the user has), ask the user to record the screen: Cmd-Shift-5,
"Record Entire Screen", then stop from the menu bar, and drag the file into the chat. Copy its path exactly as it
arrives: macOS names a recording like `Screen Recording 2026-10-21 at 10.00.00 AM.mov` with a narrow no-break space
before AM or PM, so a retyped name is not found. If a path will not resolve, list the folder with `ls` and copy the
name from there.

1. `import` turns it into a take at 30 frames a second (one video, `frames.mp4`), under the scene's name from
   `SCRIPT.md` as `--take`. A Retina recording (2560 px wide or more) is halved to its on-screen size. A second
   recording of the same scene needs `--replace`.
2. **Find the key moments.** Look through the take one frame a second: the one-frame-a-second `ffmpeg` command in
   SKILL.md's Commands writes them into the take folder as `second_001.jpg` (0 s), `second_002.jpg` (1 s) …. An
   imported take from before `frames.mp4` has no video: run `pack` on it first. For each key moment in
   `SCRIPT.md` propose the second it happens. Confirm them with the user.
3. `regions.py` compares the screen 0.5 s before and 1 s after each key moment, ignores anything smaller than the
   cursor, and marks what changed as `moment-1`, `moment-2` …. A camera key `on: 'moment-1'` then frames it;
   the stills gate shows whether it frames the part that changed.
4. **A moment with nothing marked** may be a change that takes longer to finish: run `regions.py` once more with the
   same moments, writing that one as `<s>+3` (compare 3 s after it, not 1). If it still marks nothing, frame the
   whole screen for that shot, a `rect` of `[0, 0, w, h]` from the `viewport` in the take's `frames.json` (`import`
   prints it too), and add a line to `NOTES.md` saying that moment frames the full screen.

## Takes recorded before frames.mp4

A take from before the studio packed its frames holds thousands of `f_000001.jpg` … files, about 1 GB a minute. The
studio still reads it as it is. To free the space, run `pack` from SKILL.md on each take folder: it stores the frames
as one video and deletes the JPEGs. Packing is lossy and cannot be undone: the frames decode very close to the
JPEGs, not identical. Never pack a take that a test compares against.
