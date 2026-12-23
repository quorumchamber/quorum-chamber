// What a real Chromium does to a tab behind another one: how often its timers run, and how long a message on an open
// connection waits. Browser seats answer from messages alone, so only the second number matters to them.
//
//   npx tsx devtools/hidden-tab.ts [seconds, 25]       (Chromium is Playwright's, driven directly: Playwright itself keeps every tab "visible")
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';

const secs = Number(process.argv[2] ?? 25), rest = (ms: number) => new Promise((r) => setTimeout(r, ms));
const { chromium } = createRequire(`${homedir()}/git/still/devtools/`)('playwright');

const http = createServer((_, res) => res.end('<!doctype html><title>seat</title>')).listen(0, '127.0.0.1');
await new Promise((r) => http.once('listening', r));
const port = (http.address() as AddressInfo).port, wss = new WebSocketServer({ server: http });
const chrome = spawn(chromium.executablePath(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'hidden-'))}`, '--no-first-run', '--use-mock-keychain', '--password-store=basic', '--enable-features=IntensiveWakeUpThrottling:grace_period_seconds/5', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const url: string = await new Promise((done) => { let all = ''; chrome.stderr.on('data', (d) => { all += d; const m = /ws:\/\/\S+/.exec(all); if (m) done(m[0]); }); });
const cdp = new WebSocket(url), waiting = new Map<number, (v: any) => void>();
await new Promise((r) => cdp.once('open', r));
cdp.on('message', (d) => { const m = JSON.parse(d.toString()); waiting.get(m.id)?.(m.result ?? m.error); });
let id = 0;
const call = (method: string, params = {}, sessionId?: string) => new Promise<any>((done) => { waiting.set(++id, done); cdp.send(JSON.stringify({ id, method, params, sessionId })); });

const joined = new Promise<WebSocket>((r) => wss.once('connection', r));
const { targetId } = await call('Target.createTarget', { url: `http://127.0.0.1:${port}/` });
const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
const run = async (expression: string) => (await call('Runtime.evaluate', { expression, returnByValue: true }, sessionId)).result?.value;
while (!(await run(`location.href.startsWith('http') && document.readyState === 'complete'`))) await rest(50);
await run(`window.t = 0; (function f() { t++; setTimeout(f, 1000); })(); const ws = new WebSocket('ws://127.0.0.1:${port}/'); ws.onmessage = async (e) => { const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(e.data)); ws.send(e.data); };`);
const sock = await joined, look = async (label: string) => {
  const from = await run('t'), took: number[] = [];
  for (const end = Date.now() + secs * 1000; Date.now() < end; await rest(500)) {
    const at = performance.now();
    sock.send(String(at));
    await new Promise((r) => sock.once('message', r));
    took.push(performance.now() - at);
  }
  took.sort((a, b) => a - b);
  console.log(`${label} (${await run('document.visibilityState')}): a one-second timer ran ${(await run('t')) - from} times in ${secs} s; ${took.length} messages answered in ${took[took.length >> 1].toFixed(1)} ms (median), ${took.at(-1)!.toFixed(1)} ms (slowest)`);
};
const front = await call('Target.createTarget', { url: 'about:blank' });
await call('Target.activateTarget', { targetId: front.targetId });
await rest(7_000);
await look('behind another tab');
chrome.kill();
process.exit(0);
