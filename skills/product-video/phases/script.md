# Script

`SCRIPT.md` is the film on one page, written after a probe of each flow and before any take. It opens with the brief
from step 1 and ends with `Approved: <date>` once the user approves it; every later step builds what it says. A made-up
example is [example/SCRIPT.md](../example/SCRIPT.md); read it first.

**Probe first.** Before the shot list, probe each flow to its end ([phases/footage.md](footage.md): Before the first
take, Scene files, and Probe), sending each chat request twice, so the shots follow what the app does: what a click
opens, which card an answer shows, and how often. A flow from the user's own screen recording cannot be probed: mark
its shots provisional in the shot list, and confirm them with the user once the recording exists.

## What SCRIPT.md holds

- **The brief** from step 1 at the top, as in the example, with its `Confirmed:` and `Voice key:` lines.
- **Headline**: the film in one line, what the viewer should know at the end.
- **Hook**: the first shot, at most 2 bars (about 4 seconds), on screen from the first beat.
- **Shot list**, one row per shot: the shot type (hook, footage, chain, chapter or end, see
  [reference/TIMELINE.md](../reference/TIMELINE.md)), rough beats and seconds, the on-screen line with its one accent
  word in `*stars*`, the footage it plays, and what the camera frames. Plan the beats at 124 BPM, the default track's
  tempo: a beat is about 0.5 s and a bar about 2 s. The studio step re-times them to the track it picks.
- **Every chat request exactly as it will be typed.**
- **The payoff**: the shot where the music drop lands.
- **Every hold over 2 bars, and why** (it becomes a `holds` entry, see
  [reference/TIMELINE.md](../reference/TIMELINE.md)).
- **What stays out of frame, and why**: real names, raw JSON, internal labels, a loading spinner.
- **Takes and the settings they change**: which scene changes what, the order to record them in, and how many copies
  a writing scene leaves (a file saved to cloud storage, an email sent).
- For a screen recording the user will make: the **3 to 6 key moments**, each with what changes on screen there.
  Their seconds are filled in once the recording exists (phases/footage.md).

## Shape

- **Control, then use.** First who switches it on and sets the rules, then someone using it and getting the result.
  The example film: an admin turns scheduled reports on, then someone asks for a weekly report and approves the send.
- **One idea per shot, and each idea once**: one approval card, not two.
- **Fix it at the source.** Rename the odd file, merge the fix, set the extra tools to Always allow; then frame around
  only what is left.
- **The payoff is the most striking real result**, and the drop lands on it.

## On-screen lines

- Length and accent follow [reference/LOOK.md](../reference/LOOK.md) (Type).
- Say what it means for the viewer, not which button it is: "Ask before it *sends.*", not "Click Allow once".
- Use the viewer's words and the product name they know: in an internal film, the app's own names for its features.
- In an internal film, the end card states where it runs now and what comes next, in words that are true today.
- A public film's lines, spoken and on screen, the end card included, claim only what has shipped and anyone can use
  today, and name no customer or colleague without their consent.

## A film with a voice

Each shot can carry one spoken line (`say` in the timeline). The hook and the end card say "Narrated by an AI
voice" on their own.

- **One line per shot, short enough to finish inside it.** A line takes about 1 second per 15 characters; at 124 BPM
  a 12-beat shot lasts about 6 seconds, so about 90 characters.
- **Open with the outcome.** Talk to the viewer as "you", in plain sentences of 20 words or fewer.
- **Say why each step matters**; the picture shows which button.
- **Say when something takes time** ("A few minutes later, the draft is ready"), so a cut over the wait does not
  mislead.
- **No compliance or certification claims** the product has not earned. Say what the product does.
- **Finish on the result.**
