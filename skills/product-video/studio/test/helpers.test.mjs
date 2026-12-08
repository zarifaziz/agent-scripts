// The chat helpers a scene's steps get (record.mjs makeHelpers), on small pages shaped like a
// chat panel.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '../playwright.mjs';
import { makeHelpers } from '../record.mjs';

let BROWSER;
before(async () => { BROWSER = await chromium.launch(); });
after(() => BROWSER.close());

async function page(html) {
  const p = await BROWSER.newPage({ viewport: { width: 1600, height: 1000 } });
  await p.setContent(`<!doctype html><body style="margin:0;font:16px sans-serif">${html}</body>`);
  return p;
}
const helpers = (p) => {
  const events = { events: [], marks: {} };
  return { h: makeHelpers(p, { events, now: () => 1 }), events };
};
const notes = (events) => events.events.filter((e) => e.kind === 'note').map((e) => e.name);
const startedNewChat = (p) => p.evaluate(() => document.title);

test('newChat clicks the chat\'s own "New chat" button', async () => {
  const p = await page(`<button onclick="document.title = 'new chat'">New chat</button>`);
  await helpers(p).h.newChat();
  assert.equal(await startedNewChat(p), 'new chat');
});

test('newChat confirms when the app asks first', async () => {
  const p = await page(`<button aria-label="Start new chat" onclick="document.getElementById('ask').hidden = false">+</button>
    <div id="ask" role="dialog" aria-label="Start new chat?" hidden><button onclick="document.title = 'new chat'">Start new chat</button></div>`);
  await helpers(p).h.newChat();
  assert.equal(await startedNewChat(p), 'new chat');
});

test('newChat with no such button says so within seconds', async () => {
  const p = await page('<button>Send</button>');
  const start = Date.now();
  await assert.rejects(helpers(p).h.newChat(), {
    message: 'newChat() found no "New chat" or "Start new chat" button: start the chat with the app\'s own control from probe.txt instead',
  });
  assert.ok(Date.now() - start < 15000);
});

// A turn that stops on an approval card titled by its tool, with "Stop generating" showing
// until the card is answered.
const APPROVAL = `<div id="log" role="log"><p>Reading the file…</p>
  <div id="card" role="status" aria-live="polite" style="width:300px"><h6>Save this file?</h6><p>Quarterly report.docx</p>
    <span id="buttons"><button aria-label="Not now: Quarterly report.docx">Not now</button>
    <button aria-label="Save: Quarterly report.docx" onclick="answered()">Save</button></span></div></div>
  <button id="stop" aria-label="Stop generating">■</button>
  <script>function answered() { document.getElementById('buttons').remove(); document.getElementById('stop').remove();
    document.getElementById('log').insertAdjacentHTML('beforeend', '<p>Saved.</p>'); }</script>`;

test('waitForAnswer approves a card whatever its title, and notes and marks it as an approval', async () => {
  const p = await page(APPROVAL);
  const { h, events } = helpers(p);
  assert.deepEqual(await h.waitForAnswer({ approve: [/^Save:/], timeout: 30 }), { approvals: 1, plans: 0 });
  assert.deepEqual(notes(events), ['approval-1-visible', 'answer-done']);
  assert.deepEqual(Object.keys(events.marks), ['approval-1']);
});

test('waitForAnswer stops on an approval card no pattern matches, naming its buttons', async () => {
  const p = await page(APPROVAL);
  const start = Date.now();
  await assert.rejects(helpers(p).h.waitForAnswer({ approve: [/^Allow .* once$/], timeout: 30 }), {
    message: 'an approval card is waiting with the buttons "Not now: Quarterly report.docx", "Save: Quarterly report.docx", and no approve pattern matches one: add a pattern for the button that approves',
  });
  assert.ok(Date.now() - start < 10000);
});

const CHAT = `<div role="log" style="width:400px">
    <div class="answer"><p>Saved the file to your drive.</p>
      <div class="tools" role="group"><button>Save file</button></div></div>
    <div class="question"><p>How many orders shipped last week?</p></div>
    <div class="answer"><div><p>1,284 orders shipped last week.</p><ul><li>Up 6% on the week before</li></ul></div></div>
  </div>`;

test('markAnswer marks the newest answer, also when it has no tool chips and an earlier one has', async () => {
  const p = await page(CHAT);
  const { h, events } = helpers(p);
  await h.markAnswer('answer', { message: '.answer', chips: '.tools' });
  assert.deepEqual(Object.keys(events.marks), ['answer-0', 'answer-1']);
  assert.deepEqual(events.answers, { answer: [{ tag: 'P', text: '1,284 orders shipped last week.' }, { tag: 'UL', text: 'Up 6% on the week before' }] });
});

test('markAnswer takes a locator, marks tool chips apart, and needs to be told what an answer is', async () => {
  const p = await page(CHAT);
  const { h, events } = helpers(p);
  await h.markAnswer('first', { message: p.locator('.answer').first(), chips: '.tools' });
  assert.deepEqual(Object.keys(events.marks), ['first-0', 'first-chips']);
  await assert.rejects(h.markAnswer('answer'), { message: 'markAnswer needs { message }: a CSS selector or locator that finds each answer in the chat' });
  await assert.rejects(h.markAnswer('answer', { message: '.nope' }), { message: 'there is no answer on screen to mark' });
});
