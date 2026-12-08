// A tiny app for the recorder's tests: a login wall and two switches whose state lives on the
// server, so a test can see whether a take left them changed. Clicking "Thing"'s track (its
// label) flips it; "Stubborn" sits in a wide box that ignores clicks, so only a click on the
// input itself flips it. "Forgetful" flips on the page but the server never saves it, like a
// setting whose save failed.
import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const APP = `<!doctype html><html><body style="margin:0;font:16px sans-serif">
<button id="open" style="margin:40px">Settings</button>
<div id="panel" hidden style="margin:40px"><h2>Preferences</h2>
  <label style="display:inline-block;padding:8px;border:1px solid #999">
    <input type="checkbox" role="switch" aria-label="Enable Thing" id="thing"> Thing
  </label>
  <div style="width:300px;height:40px;border:1px solid #999;margin-top:20px">
    <input type="checkbox" role="switch" aria-label="Enable Stubborn" id="stubborn">
  </div>
  <label style="display:inline-block;padding:8px;border:1px solid #999;margin-top:20px">
    <input type="checkbox" role="switch" aria-label="Enable Forgetful" id="forgetful"> Forgetful
  </label></div>
<script>
  const thing = document.getElementById('thing');
  const stubborn = document.getElementById('stubborn');
  fetch('/api/state').then((r) => r.json()).then((s) => { thing.checked = s.thing; stubborn.checked = s.stubborn; document.getElementById('forgetful').checked = s.forgetful; });
  stubborn.onchange = () => fetch('/api/state', { method: 'POST', body: JSON.stringify({ stubborn: stubborn.checked }) });
  document.getElementById('open').onclick = () => { document.getElementById('panel').hidden = false; };
  thing.onchange = () => fetch('/api/state', { method: 'POST', body: JSON.stringify({ thing: thing.checked }) });
</script></body></html>`;

export async function startApp() {
  const state = { thing: true, stubborn: true, forgetful: true };
  const server = createServer((req, res) => {
    const loggedIn = /session=ok/.test(req.headers.cookie ?? '');
    if (req.url === '/login') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<h1>Log in</h1>'); }
    if (!loggedIn) { res.writeHead(302, { location: '/login' }); return res.end(); }
    if (req.url === '/api/state' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => { Object.assign(state, JSON.parse(body)); res.writeHead(204); res.end(); });
      return;
    }
    if (req.url === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(APP);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, state, close: () => server.close() };
}

// A saved login for the fake app, where record.mjs looks for it (WALKTHROUGHS/auth/<host>.json).
export async function saveLogin(home, origin) {
  const { host, hostname } = new URL(origin);
  await mkdir(join(home, 'auth'), { recursive: true });
  await writeFile(join(home, 'auth', `${host}.json`), JSON.stringify({
    cookies: [{ name: 'session', value: 'ok', domain: hostname, path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }],
    origins: [],
  }));
}
