// The folder that holds this machine's Playwright browsers, for children run with a temporary HOME:
// they would otherwise look for Chromium under that HOME.
import { basename, dirname } from 'node:path';
import { chromium } from '../playwright.mjs';

export function browsersPath() {
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) return process.env.PLAYWRIGHT_BROWSERS_PATH;
  const exe = chromium.executablePath();
  for (let p = exe; p !== dirname(p); p = dirname(p)) {
    if (/^chromium/.test(basename(p))) return dirname(p);
  }
  throw new Error(`no chromium folder above ${exe}: set PLAYWRIGHT_BROWSERS_PATH to the folder that holds Playwright's browsers`);
}
