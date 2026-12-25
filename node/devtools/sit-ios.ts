// The page at /sit/ on a real iPhone browser, or in a web view inside an app, which is where a link pressed in X opens.
// Everything it talks to is in this process and its seat has made-up weights. The site is the build in web/out.
//
//   xcrun simctl boot "iPhone 16 Pro"      then      npx tsx devtools/sit-ios.ts [shots dir]      (APP=1 for the web view)
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, simctl, TYPES } from './ios-app/web-view.ts';
import { REAL_ROOT, room } from './sit-room.ts';
import { until } from './testchain.ts';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '../../web/out'), PORT = 3977, shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'quorum-ios-'));
mkdirSync(shots, { recursive: true });
const { prints, root, index, piece, guests, floor } = await room([926, 927]), heard = new Map<string, any>(), errors: string[] = [];

/** Runs in the phone before the site does: sends what leaves the page here, presses the button and says what it sees. */
const SHIM = `(() => {
  const real = window.fetch.bind(window), say = (kind, data) => real('/say', { method: 'POST', body: JSON.stringify([kind, data]) }).catch(() => {});
  window.fetch = (what, init) => { const url = new URL(typeof what === 'string' ? what : what.url ?? what, location.href); return url.origin === location.origin ? real(what, init) : real((url.host === 'huggingface.co' ? '/hf' : '/floor') + url.pathname, init); };
  addEventListener('error', (e) => say('error', e.message));
  addEventListener('unhandledrejection', (e) => say('error', String(e.reason?.message ?? e.reason)));
  const nap = (ms) => new Promise((r) => setTimeout(r, ms)), see = async (what, find) => { for (let i = 0; i < 300; i++) { const v = find(); if (v) return v; await nap(100); } say('stuck', [what, document.querySelector('main')?.innerText.slice(0, 700)]); throw new Error('never saw ' + what); };
  const sums = () => [...document.querySelectorAll('aside dd')].map((d) => Number(d.textContent.replace(/\\D/g, '')));
  addEventListener('load', async () => {
    const go = await see('a seat', () => [...document.querySelectorAll('main button')].find((b) => /^Take seat /.test(b.textContent)));
    await nap(4000);
    say('look', { agent: navigator.userAgent, wide: document.documentElement.scrollWidth, screen: innerWidth, caches: 'caches' in window });
    await nap(900); const t = performance.now(); go.click();
    await see('the seat', () => /You’re in\\./.test(document.querySelector('[role=status]').textContent)); say('in', Math.round(performance.now() - t)); await nap(3500); say('seen', 1);
    await see('its answers', () => sums()[0] >= 14); await nap(400); say('worked', sums());
    setInterval(() => say('sums', sums()), 1000);
    (await see('the picture', () => document.querySelector('#picture'))).scrollIntoView({ block: 'center' });
  });
})();`;

const site = createServer(async (q, r) => {
  const path = new URL(q.url!, 'http://x').pathname, send = (status: number, type: string, b: Buffer | string, more: Record<string, string> = {}) => { r.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...more }); r.end(b); };
  if (path.startsWith('/floor/')) return floor(q, r, path.slice(6));
  if (path === '/say') { let s = ''; for await (const c of q) s += c; const [kind, data] = JSON.parse(s); if (kind === 'error') errors.push(data); heard.set(kind, data); if (kind !== 'sums') console.log(kind, JSON.stringify(data).slice(0, 700)); return send(204, 'text/plain', ''); }
  if (path === '/shim.js') return send(200, 'text/javascript', SHIM);
  if (path === '/olmoe.prints') return send(200, 'application/octet-stream', prints);
  if (path.startsWith('/hf/')) { if (path.endsWith('.json')) return send(200, 'application/json', index); const got = piece(q.headers.range); await new Promise((go) => setTimeout(go, 300)); return send(206, 'application/octet-stream', got.bytes, { 'content-range': got.range }); }
  let file = join(OUT, normalize(decodeURIComponent(path)));
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!file.startsWith(OUT) || !existsSync(file)) return send(404, 'text/plain', '');
  const type = TYPES[extname(file)] ?? 'application/octet-stream';
  send(200, type, type === 'text/html' ? readFileSync(file, 'utf8').replace('<head>', '<head><script src="/shim.js"></script>') : type === 'text/javascript' ? readFileSync(file, 'utf8').replaceAll(REAL_ROOT, root) : readFileSync(file));
});
await new Promise<void>((go) => site.listen(PORT, '127.0.0.1', go));

const wait = (kind: string, secs: number) => until(kind, () => { if (heard.has('stuck')) throw new Error(`the page got stuck: ${JSON.stringify(heard.get('stuck'))}`); return heard.has(kind); }, secs), shot = (name: string) => void simctl('io', 'booted', 'screenshot', join(shots, `${name}.png`));
const url = `http://127.0.0.1:${PORT}/sit/`, id = process.env.APP ? app() : 'com.apple.mobilesafari';
if (process.env.APP) simctl('launch', '--terminate-running-process', 'booted', id, url); else simctl('openurl', 'booted', url);
await wait('look', 60); shot('sit-ios-1-look');
await wait('seen', 60); shot('sit-ios-2-in');
await wait('worked', 60);
await new Promise((go) => setTimeout(go, 2500)); shot('sit-ios-3-picture');
assert.equal(heard.get('look').wide, heard.get('look').screen, 'nothing sticks out');
assert.equal(guests.same, guests.answered);

// Somebody goes to another app for a while. The seat goes on when they come back.
await wait('sums', 5);
simctl('launch', 'booted', 'com.apple.Preferences');
await new Promise((go) => setTimeout(go, 25_000));
const before = guests.answered;
simctl('launch', 'booted', id);
await until('the seat to go on', () => guests.answered > before + 3, 40);
await new Promise((go) => setTimeout(go, 1500)); shot('sit-ios-4-back');
console.log(`the phone sat down in ${heard.get('in')} ms and answered ${guests.answered} calls, ${guests.same} the same`, heard.get('sums'));
assert.equal(guests.same, guests.answered);
assert.deepEqual(errors, []);
simctl('terminate', 'booted', id);
process.exit(0);
