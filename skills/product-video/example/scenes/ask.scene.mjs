// Ask the assistant to email this week's report, and allow the send once. Each take sends one
// more email to the demo inbox: keep takes few, and delete the copies afterwards.
async function ask({ page, type, click, mark, note }, prompt) {
  await mark('chat-panel', page.getByRole('complementary', { name: 'Assistant' }));
  await type(page.getByRole('textbox', { name: 'Ask the assistant' }), prompt, 'prompt');
  await page.waitForTimeout(350);
  await click(page.getByRole('button', { name: 'Send' }), 'send');
  note('sent');
}

export default {
  url: 'https://app.example.com/home',
  scale: 2,
  before: async ({ page }) => {
    await page.getByRole('button', { name: 'Switch workspace' }).click();
    await page.getByRole('menuitem', { name: 'Demo workspace' }).click();
    await page.getByRole('link', { name: 'Weekly sales' }).click();
    await page.waitForURL(/dashboards/);
  },
  steps: [
    { do: ({ newChat }) => newChat() },                                   // fresh chat, no old history
    { say: 'Ask before it sends.',
      do: async (h) => {
        await ask(h, 'Email this report to me every Monday');
        // A plan card's Confirm on some runs, then the approval card's "Allow … once".
        await h.waitForAnswer({ approve: [/^Confirm/, /^Allow .* once$/], timeout: 240 });
        await h.pause(0.8);
        // Each answer in this app is an <article>; the tools it used sit in its [role="group"].
        await h.markAnswer('answer', { message: 'article', chips: '[role="group"]' });
      },
      check: ({ page }) => page.getByText('Scheduled', { exact: false }) },
    { do: async ({ pause }) => pause(2.5),
      mark: { 'schedule-link': ({ page }) => page.getByRole('link').filter({ hasText: /Every Monday/ }).last() } },
  ],
};
