/// <reference types="node" />
import path from "node:path";
import { defineConfig } from "@playwright/test";
import base from "../playwright.config";

/**
 * Recording config for narrated demo videos.
 *
 * Differs from the test config in four ways that all matter for a recording:
 * video is always kept rather than only on failure; runs are serial and
 * unretried so the narration marks line up with one clean take; the frame size
 * is fixed rather than being whatever the recording machine's screen is; and
 * auth is dropped.
 *
 * Auth is dropped because the demo spec logs in itself. Inheriting the base
 * config's `globalSetup` and `storageState` would hard-fail on any machine
 * without the saved auth states it expects.
 *
 *   DEMO_BASE_URL=http://localhost:3001 npx playwright test --config e2e/playwright.demo.config.ts
 */
export default defineConfig({
  ...base,
  // A relative `testDir` in the base config resolves against this config's own
  // directory, `e2e/`, instead of the repo root, and nothing is found; name the root.
  testDir: path.resolve(__dirname, ".."),
  testMatch: "**/*.demo.ts",
  globalSetup: undefined,
  globalTeardown: undefined,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  outputDir: "demo-output",
  use: {
    ...base.use,
    storageState: undefined,
    baseURL: process.env.DEMO_BASE_URL ?? base.use?.baseURL ?? "http://localhost:3000",
    headless: true,
    video: { mode: "on", size: { width: 1280, height: 720 } },
    viewport: { width: 1280, height: 720 },
    trace: "off",
    screenshot: "off",
  },
  projects: [{ name: "chromium", use: { viewport: { width: 1280, height: 720 } } }],
});
