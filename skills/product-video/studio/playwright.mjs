// Playwright, with the Chromium that setup.sh installs into studio/.browsers, so the studio needs
// nothing outside its own folder. Without that folder, Playwright's usual cache is used.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const STUDIO = dirname(fileURLToPath(import.meta.url));
export const BROWSERS = join(STUDIO, '.browsers');
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(BROWSERS)) process.env.PLAYWRIGHT_BROWSERS_PATH = BROWSERS;
export const { chromium } = createRequire(join(STUDIO, 'package.json'))('playwright');
