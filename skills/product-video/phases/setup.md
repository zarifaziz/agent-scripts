# Setup

Open this page when `setup.sh --check` does not print `ready`, or when a film needs a voice key. The commands are in
SKILL.md's Commands section.

## Installing the studio

Run `setup.sh`. It installs the studio's own parts itself, inside the skill folder and `~/walkthroughs/.tracks/`
(Playwright with Chromium, a Python venv with numpy, the music tracks), and adds the allow rules. A missing system
tool (Homebrew, Node 22 or later, ffmpeg, python3) stops it before anything is installed, printed with the command
that installs it: ask the user to approve each install, run it, then run `setup.sh` again. Repeat until
`setup.sh --check` prints `ready`.

**Homebrew** is the exception: its installer needs the user's Mac password typed in a terminal, which the agent's
commands cannot do. Ask the user to open the Terminal app and run the first line below. On an Apple silicon Mac
(Apple menu > About This Mac shows an M chip) they also run the other two, which put `brew` on the path; an Intel Mac
has it there already.

```
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
echo 'eval "$(/opt/homebrew/bin/brew shellenv)"' >> ~/.zprofile
eval "$(/opt/homebrew/bin/brew shellenv)"
```

Then they quit and reopen Claude Code and type: `Homebrew is installed. Carry on setting up the product-video
studio.` On that, run `setup.sh` again.

**When setup stops:**

- `~/walkthroughs` is a link or a file: ask the user to move it aside, then run setup again.
- `CLAUDE_CONFIG_DIR` is set but is not a full path starting with `/`: ask the user to set it to the full path, or to
  unset it.
- When the user keeps films elsewhere with `WALKTHROUGHS`, setup says so and carries on; that is expected.

## Voice key

The voice uses an OpenAI API key, from whichever OpenAI account the user's organisation approves for this. The user
saves it themselves: never ask for it in chat, never write it anywhere, never print it.

Ask them to run this one line in the Terminal app and paste the key at its prompt. It works in zsh and bash, shows
nothing while they paste, keeps the key out of the terminal's history, makes the file readable by them only, and
writes nothing when they just press Return:

```
(umask 077; printf 'Paste the key, then press Return: '; read -rs k && [ -n "$k" ] && { [ ! -e ~/walkthroughs/.env ] || chmod 600 ~/walkthroughs/.env; } && printf 'OPENAI_API_KEY=%s\n' "$k" >| ~/walkthroughs/.env; echo)
```

With `WALKTHROUGHS` set, the file is `.env` in that folder instead: change the path in the line and in the key check.
`voice.mjs` takes the key from this file even when the user's shell has its own `OPENAI_API_KEY`.

Then run the key check. It prints `1` when the line is there, without showing the key. On `0` or an error, ask the
user what the Terminal showed and have them run the line again; never ask for the key itself.

When OpenAI turns the key down, `voice.mjs` names where the key came from: the `.env` file, or an `OPENAI_API_KEY`
the shell exported (used only when the file has none). The user saves a new key the same way. The key check cannot
tell a new key from the old one, so run `voice.mjs` again to confirm.
