// Workspace settings: the Scheduled reports switch off, then on again. This flips it for everyone
// in the workspace while the take runs; restore puts it back.
const SWITCH = (page) => page.getByRole('switch', { name: 'Scheduled reports' });
const SETTINGS = (page) => page.getByRole('link', { name: 'Workspace settings' });

export default {
  url: 'https://app.example.com/home',
  scale: 3,                       // the switch sits far from its label: room to zoom
  // Runs on every arrival, so the reads, the take and the restore all happen in the demo workspace.
  before: async ({ page }) => {
    await page.getByRole('button', { name: 'Switch workspace' }).click();
    await page.getByRole('menuitem', { name: 'Demo workspace' }).click();
    await page.waitForTimeout(1500);
  },
  steps: [
    { say: 'Admins turn scheduled reports on or off.',
      do: ({ click, page }) => click(SETTINGS(page), 'nav-settings'),
      check: ({ page }) => page.getByRole('heading', { name: 'Workspace settings' }),
      mark: {
        'reports-label': ({ page }) => page.getByText('Scheduled reports', { exact: true }),
        'reports-switch': ({ page }) => SWITCH(page).locator('xpath=..'),
      } },
    { do: async ({ hover, pause, page }) => { await pause(1); await hover(SWITCH(page).locator('xpath=..'), 0.9, 'reports-switch'); } },
    { do: ({ toggle, page }) => toggle('reports-off', SWITCH(page), false) },
    { do: async ({ toggle, pause, page }) => { await pause(1.3); await toggle('reports-on', SWITCH(page), true); await pause(1.5); } },
  ],
  restore: {
    'Scheduled reports switch': {
      open: async ({ page }) => {
        await SETTINGS(page).click();
        await page.getByRole('heading', { name: 'Workspace settings' }).waitFor();
      },
      read: ({ page }) => SWITCH(page).isChecked(),
      set: ({ toggle, page }, value) => toggle('restore-reports', SWITCH(page), value),
    },
  },
};
