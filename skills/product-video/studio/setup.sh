#!/bin/bash
# Sets the studio up on a Mac, or checks that it is.
#
#   studio/setup.sh --skill-dir <dir> [--settings <file>]          install everything, add the allow rules
#   studio/setup.sh --skill-dir <dir> [--settings <file>] --check  print "ready" when everything is in place
#
# <dir> is the skill folder as SKILL.md sees it (${CLAUDE_SKILL_DIR}). --settings defaults to
# settings.json in CLAUDE_CONFIG_DIR, or in ~/.claude. Installs go inside studio/ (node_modules,
# Chromium in .browsers, .venv); tracks go to ~/walkthroughs/.tracks/. The allow rules cover
# ~/walkthroughs only: WALKTHROUGHS moves the films and tracks, and Claude then asks before writing
# there. Packages come from the public npm registry and PyPI, never a private
# mirror whose login expires.
set -uo pipefail

SKILL="" SETTINGS="" CHECK=0
while [ $# -gt 0 ]; do
  case "$1" in
    --skill-dir) SKILL="$2"; shift 2 ;;
    --settings) SETTINGS="$2"; shift 2 ;;
    --check) CHECK=1; shift ;;
    *) echo "unknown option $1"; echo "usage: setup.sh --skill-dir <dir> [--settings <file>] [--check]"; exit 1 ;;
  esac
done
if [ -z "$SKILL" ] || [ ! -d "$SKILL/studio" ]; then
  echo "usage: setup.sh --skill-dir <dir> [--settings <file>] [--check]  (<dir> must hold studio/)"
  exit 1
fi
if [ -z "$SETTINGS" ]; then
  # Claude Code takes CLAUDE_CONFIG_DIR as it is, with no ~ expanded
  if [ -n "${CLAUDE_CONFIG_DIR+set}" ] && [ "${CLAUDE_CONFIG_DIR#/}" = "$CLAUDE_CONFIG_DIR" ]; then
    echo "CLAUDE_CONFIG_DIR must be a full path starting with /, not \"$CLAUDE_CONFIG_DIR\": Claude Code does not expand ~ in it"
    exit 1
  fi
  SETTINGS="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json"
fi
STUDIO="$SKILL/studio"
WALK="${WALKTHROUGHS:-$HOME/walkthroughs}"
NEEDS_GB=5
problems=0
problem() { echo "$1"; problems=$((problems + 1)); }

# ---------- tools: each missing one with the command that installs it ----------
command -v brew >/dev/null 2>&1 || problem 'Homebrew is missing: install it with /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'
if command -v node >/dev/null 2>&1; then
  major=$(node -p 'process.versions.node.split(".")[0]')
  [ "$major" -ge 22 ] || problem "Node $(node -v) is too old (22 or later): install it with brew install node"
else
  problem "Node is missing: install it with brew install node"
fi
for tool in ffmpeg ffprobe; do
  command -v $tool >/dev/null 2>&1 || problem "$tool is missing: install it with brew install ffmpeg"
done
command -v python3 >/dev/null 2>&1 || problem "python3 is missing: install it with brew install python"
free_kb=$(df -Pk "$HOME" | awk 'NR == 2 { print $4 }')
[ "$free_kb" -ge $((NEEDS_GB * 1024 * 1024)) ] || problem "only $((free_kb / 1024 / 1024)) GB free; setup and a first film need about $NEEDS_GB GB: under 1 GB for the tools and tracks, about 1 GB a minute for a take's frames until it is packed, about 0.5 GB a minute of film for decoded frames per format while it renders, and room to spare"

if [ $CHECK -eq 0 ]; then
  if [ $problems -gt 0 ]; then echo "install the tools above, then run setup.sh again"; exit 1; fi
  set -e
  # before anything is written there
  node "$STUDIO/settings.mjs" folder
  echo "installing Playwright and Chromium into $STUDIO"
  (cd "$STUDIO" && npm ci --registry https://registry.npmjs.org --no-audit --no-fund && PLAYWRIGHT_BROWSERS_PATH="$STUDIO/.browsers" npx --registry https://registry.npmjs.org playwright install chromium)
  echo "making the Python venv with numpy in $STUDIO/.venv"
  python3 -m venv "$STUDIO/.venv"
  "$STUDIO/.venv/bin/pip" install --quiet --index-url https://pypi.org/simple numpy pytest
  node "$STUDIO/tracks.mjs" download "$STUDIO/tracks.json" "$WALK/.tracks"
  node "$STUDIO/settings.mjs" add "$SETTINGS" "$SKILL"
  set +e
  echo "set up: run setup.sh --skill-dir $SKILL --check"
  exit 0
fi

# ---------- --check ----------
[ -x "$STUDIO/.venv/bin/python" ] && "$STUDIO/.venv/bin/python" -c 'import numpy' 2>/dev/null || problem "the Python venv with numpy is missing: run setup.sh --skill-dir $SKILL"
(cd "$STUDIO" && node --input-type=module -e 'const { chromium } = await import("./playwright.mjs"); (await import("node:fs")).accessSync(chromium.executablePath())') 2>/dev/null || problem "Playwright or Chromium is missing: run setup.sh --skill-dir $SKILL"
while read -r line; do
  problem "$line: run setup.sh --skill-dir $SKILL"
done < <(node "$STUDIO/tracks.mjs" check "$STUDIO/tracks.json" "$WALK/.tracks" 2>&1)
rules=$(node "$STUDIO/settings.mjs" check "$SETTINGS" "$SKILL" 2>&1) || { echo "$rules"; problems=$((problems + 1)); }
if [ $problems -eq 0 ]; then
  # The fixture film, built and rendered as stills: the tools work together, not just exist.
  work=$(mktemp -d)
  if ! (cd "$STUDIO" && node test/fixture.mjs "$work/film" >/dev/null && node render.mjs --film "$work/film" --stills bars --out "$work/out" >/dev/null) 2>"$work/err"; then
    problem "the fixture film did not render: $(tail -3 "$work/err")"
  fi
  rm -rf "$work"
fi
if [ $problems -eq 0 ]; then echo ready; exit 0; fi
echo "not ready: $problems problem(s) above"
exit 1
