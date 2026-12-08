# studio

The product-video engine and its tools. Install once with `setup.sh --skill-dir <the skill folder>`
(it checks the tools, installs Playwright, Chromium into `.browsers/` and a venv with numpy and pytest,
downloads the music tracks and adds the Claude Code allow rules), then `setup.sh --skill-dir <dir> --check`
prints `ready`. To install by hand instead, from this folder:

```
npm ci --registry https://registry.npmjs.org
PLAYWRIGHT_BROWSERS_PATH=.browsers npx playwright install chromium
python3 -m venv .venv
.venv/bin/pip install --index-url https://pypi.org/simple numpy pytest
```

`npm test` runs every test (node `test/*.test.mjs`, then pytest on `test/`). It needs ffmpeg.
The fixture film is generated at test time; `npm run goldens` rewrites the golden stills in
`test/goldens/` after a deliberate change to how the fixture film looks. Goldens are tied to the Chromium
build Playwright pins and to the machine's text rendering: if they fail on a new machine with
no engine change, look at the stills it wrote first, then run `npm run goldens`.

A take is stored as one video, `frames.mp4` (H.264, CRF 14, 4:2:0 full range like the screencast's JPEGs), with
`frames.json` keeping each frame's real time and its index in the video: `frames.mjs` packs it after `record` and
`import`, and decodes the stretches a render shows into a temporary folder. Takes still made of JPEGs are read as
they are; `record.mjs <film> pack <scene>` converts one.
