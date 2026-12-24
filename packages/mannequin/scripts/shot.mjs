// Screenshots a page in headless Chromium (the Playwright build already on this machine), waiting for window.__ready.
// usage: [SHOT_EVAL=<js>] [SHOT_WAIT=<ms>] node scripts/shot.mjs <url> <out.png> [width] [height]
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';

const [url, out, w = '600', h = '900'] = process.argv.slice(2);
const bin = process.env.CHROME_BIN ?? `${homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const chrome = spawn(bin, ['--remote-debugging-port=0', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--no-first-run',
  '--user-data-dir=' + (process.env.TMPDIR ?? '/tmp') + '/mq-chrome', `--window-size=${w},${h}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const wsUrl = await new Promise((res, rej) => {
  let buf = '';
  chrome.stderr.on('data', (d) => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) res(m[1]); });
  setTimeout(() => rej(new Error('chrome did not start: ' + buf)), 15000);
});
const ver = await (await fetch(wsUrl.replace('ws://', 'http://').replace(/\/devtools\/browser\/.*/, '/json/list'))).json();
const page = ver.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map(); const logs = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.consoleAPICalled') logs.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  if (m.method === 'Runtime.exceptionThrown') logs.push('EXC ' + JSON.stringify(m.params.exceptionDetails).slice(0, 400));
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: +w, height: +h, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url });
let ok = false;
for (let i = 0; i < 300 && !ok; i++) {
  await new Promise((r) => setTimeout(r, 200));
  const r = await send('Runtime.evaluate', { expression: '(window.__mq && window.__mq.error) ? "E:" + window.__mq.error : window.__error ? "E:" + window.__error : !!(window.__ready || (window.__mq && window.__mq.ready))', returnByValue: true });
  const v = r.result?.result?.value;
  if (typeof v === 'string') { console.error(v); break; }
  ok = v === true;
}
// optional interaction before the picture: SHOT_EVAL (a script, may return a promise) and SHOT_WAIT (ms)
if (ok && process.env.SHOT_EVAL) {
  const r = await send('Runtime.evaluate', { expression: process.env.SHOT_EVAL, awaitPromise: true, returnByValue: true });
  console.log('eval:', JSON.stringify(r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description ?? null));
}
if (process.env.SHOT_WAIT) await new Promise((r) => setTimeout(r, Number(process.env.SHOT_WAIT)));
const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
if (logs.length) console.error(logs.join('\n'));
console.log(ok ? `saved ${out}` : `saved ${out} (page not ready)`);
ws.close(); chrome.kill();
