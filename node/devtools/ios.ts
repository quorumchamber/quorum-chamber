// A seat held by a real iPhone browser: the claim, the reading, the answers and the payout, in Safari on Apple's iPhone simulator.
// The chain, the relay, the model files (made-up weights of the real size) and the wallet all run in this process, on
// 127.0.0.1 only, and the site is the build in web/out. The page is told where they are by a script put before its own,
// which also does the tapping, because a simulator has no driver.
//
//   xcrun simctl boot "iPhone 16 Pro"      then      npx tsx devtools/ios.ts [shots dir]      (APP=1 for a web view in an app, which is what a wallet's own browser is,
//   FILM=1 for a recording to show people: slower, with a dot where it taps, at the price we really pay)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair, Transaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import bs58 from 'bs58';
import { ins, pda } from '../src/chain/program.ts';
import { sendIxs } from '../src/chain/send.ts';
import { merkleTree } from '../src/model/merkle.ts';
import { Arena, quantBatch } from '../src/real/arena.ts';
import { moeSeatBytes } from '../src/real/holder.ts';
import { LocalExperts, OLMOE as C, expertLeaf, seatCount } from '../src/real/moe.ts';
import { openSecond } from '../src/real/second.ts';
import { RELAY_URL, Relay } from '../src/relay/relay.ts';
import { Near, Noise, published } from './noise.ts';
import { RPC, testChain, until } from './testchain.ts';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '../../web/out'), PORT = 3977, SEATS = Number(process.env.SEATS ?? 8);
/** What a million calls cost. A test pays fifty times more, so that a short one is worth a payout. */
const PRICE = (process.env.FILM === '1' ? 2n : 100n) * 1_000_000n;
const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'quorum-ios-')), U = 1_000_000n, MODEL = 3;
mkdirSync(shots, { recursive: true });
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain' };
const simctl = (...a: string[]) => execFileSync('xcrun', ['simctl', ...a], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });

/** Builds the app with the web view and puts it on the simulator. Its keychain entry is where the web view keeps the key that wraps the page's keys. */
function app(): string {
  const id = 'dev.quorum.webview', dir = join(mkdtempSync(join(tmpdir(), 'quorum-app-')), 'Webview.app'), sdk = execFileSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], { encoding: 'utf8' }).trim();
  mkdirSync(dir);
  writeFileSync(join(dir, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleName</key><string>Webview</string><key>CFBundleExecutable</key><string>Webview</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>1.0</string><key>CFBundleVersion</key><string>1</string><key>MinimumOSVersion</key><string>17.0</string><key>UILaunchScreen</key><dict/><key>UIViewControllerBasedStatusBarAppearance</key><true/><key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict></dict></plist>`);
  // An app from the store has an identity the keychain knows it by. On the simulator that is a section in the program.
  const rights = join(dir, '../rights.plist');
  writeFileSync(rights, `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>application-identifier</key><string>QUORUMTEST.${id}</string><key>keychain-access-groups</key><array><string>QUORUMTEST.${id}</string></array></dict></plist>`);
  execFileSync('xcrun', ['swiftc', '-parse-as-library', ...(process.env.APP === 'plain' ? [] : ['-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__entitlements', '-Xlinker', rights]), '-sdk', sdk, '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-ios17.0-simulator`, join(dirname(fileURLToPath(import.meta.url)), 'ios-app/main.swift'), '-o', join(dir, 'Webview')], { stdio: 'inherit' });
  execFileSync('codesign', ['--force', '--sign', '-', dir], { stdio: 'ignore' });
  simctl('install', 'booted', dir);
  return id;
}

/** Runs in the phone before the site does. */
const FILM = process.env.FILM === '1';
const shim = (o: { address: string; key: number[]; relay: string; seats: number; film: boolean }) => `(() => {
  const o = ${JSON.stringify(o)}, real = window.fetch.bind(window), Socket = window.WebSocket;
  const say = (kind, data) => real('/say', { method: 'POST', body: JSON.stringify([kind, data]) }).catch(() => {});
  window.fetch = (what, init) => {
    const url = new URL(typeof what === 'string' ? what : what.url ?? what, location.href);
    if (url.origin === location.origin) return real(what, init);
    const headers = new Headers(init?.headers); headers.set('x-for', url.href);
    return real('/out', { ...init, mode: 'cors', headers, method: 'POST', body: init?.body ?? '' });
  };
  window.WebSocket = class extends Socket { constructor(url, p) { super(String(url).startsWith('${RELAY_URL.replace('https', 'wss')}') ? o.relay + new URL(url).pathname : url, p); } };
  addEventListener('error', (e) => say('error', e.message));
  addEventListener('unhandledrejection', (e) => say('error', String(e.reason?.message ?? e.reason)));
  const account = { address: o.address, publicKey: Uint8Array.from(o.key), chains: ['solana:mainnet'], features: ['solana:signAndSendTransaction'] };
  const icon = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect width="20" height="20" rx="5" fill="#8b93a7"/></svg>');
  const wallet = { version: '1.0.0', name: 'Test wallet', icon, chains: ['solana:mainnet'], accounts: [], features: {
    'standard:connect': { version: '1.0.0', connect: async () => ({ accounts: [account] }) },
    'solana:signAndSendTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0], signAndSendTransaction: async ({ transaction }) => [{ signature: Uint8Array.from(await (await real('/sign', { method: 'POST', body: JSON.stringify([...transaction]) })).json()) }] },
  } };
  const announce = (api) => api.register(wallet);
  dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: announce }));
  addEventListener('wallet-standard:app-ready', (e) => announce(e.detail));

  const nap = (ms) => new Promise((r) => setTimeout(r, ms)), box = () => document.querySelector('#claim');
  const see = async (what, find) => { for (let i = 0; i < 300; i++) { const v = find(); if (v) return v; await nap(100); } say('stuck', [what, box()?.innerText.slice(0, 900)]); throw new Error('never saw ' + what); };
  const button = (re) => [...(box()?.querySelectorAll('button') ?? [])].find((b) => re.test(b.textContent) && !b.disabled);
  const app = window.webkit?.messageHandlers?.tap, dot = async (el) => {
    const at = el.getBoundingClientRect(), d = document.createElement('i');
    d.style.cssText = 'position:fixed;z-index:9999;width:54px;height:54px;border-radius:50%;background:rgba(255,255,255,.62);box-shadow:0 0 0 1px rgba(0,0,0,.25);pointer-events:none;left:' + (at.left + at.width / 2 - 27) + 'px;top:' + (at.top + at.height / 2 - 27) + 'px';
    document.documentElement.append(d);
    d.animate([{ transform: 'scale(1.5)', opacity: 0 }, { transform: 'scale(1)', opacity: 1, offset: 0.35 }, { transform: 'scale(.82)', opacity: 1, offset: 0.55 }, { transform: 'scale(1.25)', opacity: 0 }], { duration: 620, easing: 'ease-out' }).onfinish = () => d.remove();
    await nap(330);
  }, tap = async (el) => { if (o.film) await dot(el); if (!app) return el.click(); window.tapped = el; app.postMessage('tapped.click()'); };
  const goto = async (el) => { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); await nap(700); };
  addEventListener('load', async () => {
    say('phone', { agent: navigator.userAgent, secure: isSecureContext, lock: 'wakeLock' in navigator, locks: !!navigator.locks, cores: navigator.hardwareConcurrency, coarse: matchMedia('(pointer: coarse)').matches });
    if ('wakeLock' in navigator) navigator.wakeLock.request('screen').then((l) => { say('lit', true); l.release(); }, (e) => say('lit', String(e)));
    try {
      const pair = await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify']), open = indexedDB.open('trial', 1), got = (r) => new Promise((y, n) => { r.onsuccess = () => y(r.result); r.onerror = () => n(r.error); });
      open.onupgradeneeded = () => open.result.createObjectStore('s');
      const db = await got(open);
      await got(db.transaction('s', 'readwrite').objectStore('s').put(pair.privateKey, 'k'));
      const back = await got(db.transaction('s').objectStore('s').get('k'));
      say('keeps a key', [String(back), (await crypto.subtle.sign('Ed25519', back, new Uint8Array(1))).byteLength]);
    } catch (e) { say('keeps a key', String(e)); }
    const mine = await see('a wallet or seats', () => button(/^Test wallet$/) || /are open in this tab/.test(box()?.innerText ?? ''));
    if (mine !== true) {
      await goto(mine); tap(mine);
      await see('the price', () => /Costs /.test(box().innerText));
      const range = document.querySelector('#claim-count'); await goto(range);
      const slide = (v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(range, v); range.dispatchEvent(new Event('input', { bubbles: true })); };
      if (o.film) { slide(1); await nap(1600); say('slide', Date.now()); for (let v = 2; v < o.seats; v++) { slide(v); await nap(110); } }
      slide(o.seats);
      const go = await see('the claim', () => button(new RegExp('^Claim ' + o.seats + ' seats'))); await goto(go); say('ready', 0); await nap(o.film ? 1100 : 500);
      tap(go);
      await see('the reading', () => /Reading your/.test(box().innerText)); say('reading', 0);
    }
    const t = performance.now();
    await see('the seats open', () => /are open in this tab/.test(box().innerText)); await nap(1200); say('open', [Math.round(performance.now() - t), /The screen stays on by itself/.test(box().innerText) ? 'lit' : /Tap anywhere to keep/.test(box().innerText) ? 'wants a tap' : 'dark']);
    if (o.film) {
      await see('calls', () => Number(box().querySelector('dl dd').textContent) >= 96);
      await tap(button(/^Show off your seats$/)); await nap(500);
      const pic = await see('the picture', () => box().querySelector('canvas[aria-label*="lit on"]')); pic.scrollIntoView({ behavior: 'smooth', block: 'center' });
      await nap(3200); return say('worked', 0);
    }
    const sums = () => [...box().querySelectorAll('dl dd')].map((d) => d.textContent);
    await see('calls', () => sums()[0] !== '0' && button(/^Collect /)); await nap(1500); say('worked', sums());
    tap(button(/^Collect /));
    await see('the payout', () => sums()[2] !== '$0'); await nap(1500); say('paid', sums());
  });
})();`;

async function main() {
  const { conn, admin, holder: fund, pay, usdc, stop } = await testChain(1n), holder = await fund(1, 80_500n), house = await fund(1, 0n);
  await pay(house.publicKey, 5n);
  const total = seatCount(C), from = holder.publicKey.toBytes().slice(0, 4).reduce((n, b, i) => n + b * 256 ** i, 0) % total, mine = Array.from({ length: SEATS }, (_, i) => (from + i) % total).sort((a, b) => a - b);
  const source = new Noise(), arena = new Arena(), own = new LocalExperts(arena, C);
  await own.load(source, mine);
  const prints = Buffer.concat(Array.from({ length: total }, (_, s) => (mine.includes(s) ? Buffer.from(expertLeaf(arena, own.held.get(s)!)) : Buffer.alloc(32, s % 251)))), files = await published(source, mine);
  await sendIxs(conn, [ins.createModel(admin.publicKey, { id: MODEL, name: C.name, weightsRoot: merkleTree(Array.from({ length: total }, (_, s) => prints.subarray(s * 32, s * 32 + 32))).root, layers: C.layers, denseLayers: 0, experts: C.experts, topK: C.topK, hidden: C.hidden, expertBytes: moeSeatBytes(C) })], [admin]);
  const relay = new Relay(), relayUrl = await relay.listen(), heard = new Map<string, any>(), errors: string[] = [], strange = new Set<string>();
  let second: Awaited<ReturnType<typeof openSecond>> | null = null, pieces = 0;

  const site = createServer(async (q, r) => {
    const parts: Buffer[] = [];
    for await (const p of q) parts.push(p as Buffer);
    const body = Buffer.concat(parts), send = (status: number, type: string, b: Buffer | string, more: Record<string, string> = {}) => { r.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...more }); r.end(b); };
    try {
      const path = new URL(q.url!, 'http://x').pathname;
      if (path === '/say') { const [kind, data] = JSON.parse(body.toString()); if (kind === 'error') errors.push(data); else heard.set(kind, data); console.log(kind, JSON.stringify(data).slice(0, 700)); return send(204, 'text/plain', ''); }
      if (path === '/shim.js') return send(200, 'text/javascript', shim({ address: holder.publicKey.toBase58(), key: [...holder.publicKey.toBytes()], relay: relayUrl.replace('http', 'ws'), seats: SEATS, film: FILM }));
      if (path === '/sign') { const tx = Transaction.from(Uint8Array.from(JSON.parse(body.toString()))); tx.partialSign(holder); return send(200, 'application/json', JSON.stringify([...bs58.decode(await conn.sendRawTransaction(tx.serialize()))])); }
      if (path === '/olmoe.prints') return send(200, 'application/octet-stream', prints);
      if (path === '/out') {
        const to = new URL(String(q.headers['x-for']));
        if (to.host === 'solana-rpc.publicnode.com') return send(200, 'application/json', await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).text());
        if (to.origin === RELAY_URL) { const a = await fetch(`${relayUrl}${to.pathname}${to.search}`); return send(a.status, 'application/json', Buffer.from(await a.arrayBuffer())); }
        if (to.host === 'huggingface.co') {
          if (to.pathname.endsWith('.json')) return send(200, 'application/json', files.index);
          const range = /bytes=(\d+)-(\d+)/.exec(q.headers.range ?? ''), a = Number(range?.[1] ?? 0), b = Math.min(Number(range?.[2] ?? files.file.length - 1), files.file.length - 1);
          pieces++;
          await new Promise((go) => setTimeout(go, 300));
          return send(206, 'application/octet-stream', files.file.subarray(a, b + 1), { 'content-range': `bytes ${a}-${b}/${files.file.length}` });
        }
        if (to.pathname === '/v1/holders') { await second?.meet(); return send(200, 'application/json', JSON.stringify(second ? { ...second.who(), ageMs: 0 } : null)); }
        strange.add(to.host + to.pathname);
        return send(503, 'application/json', '{}');
      }
      let file = join(OUT, normalize(decodeURIComponent(path)));
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
      if (!file.startsWith(OUT) || !existsSync(file)) return send(404, 'text/plain', '');
      const type = TYPES[extname(file)] ?? 'application/octet-stream';
      send(200, type, type === 'text/html' ? readFileSync(file, 'utf8').replace('<head>', '<head><script src="/shim.js"></script>') : readFileSync(file));
    } catch (e) { errors.push((e as Error).message); send(500, 'text/plain', ''); }
  });
  await new Promise<void>((go) => site.listen(PORT, '127.0.0.1', go));

  const film = spawn('xcrun', ['simctl', 'io', 'booted', 'recordVideo', '--codec=h264', '--force', join(shots, 'phone.mp4')], { stdio: 'ignore' });
  const done = async () => { film.kill('SIGINT'); await new Promise((go) => film.once('exit', go)); };
  const wait = (kind: string, secs: number) => until(kind, () => { if (heard.has('stuck')) throw new Error(`the page got stuck: ${JSON.stringify(heard.get('stuck'))}`); return heard.has(kind); }, secs);
  const shot = (name: string) => void simctl('io', 'booted', 'screenshot', join(shots, `${name}.png`));
  try {
    const url = `http://127.0.0.1:${PORT}/seat/#claim`;
    if (process.env.APP) simctl('launch', '--terminate-running-process', 'booted', app(), url); else simctl('openurl', 'booted', url);
    await wait('phone', 40);
    const phone = heard.get('phone');
    assert.ok(phone.secure && phone.locks && phone.coarse, 'a page this browser trusts');
    await wait('ready', 40); shot('1-ready');
    await wait('reading', 40); shot('2-reading');
    await wait('open', 60); shot('3-open');
    assert.equal(relay.seats.size, 1);
    // Only the app can tap for real, and an iPhone keeps its screen on for nobody else.
    assert.equal(heard.get('open')[1], process.env.APP ? 'lit' : 'wants a tap');
    const session = Keypair.generate(), tab = pda.tab(house.publicKey, 1n);
    await sendIxs(conn, [ins.openTab(house.publicKey, usdc, 1n, 5n * U, session.publicKey)], [house]);
    second = await openSecond({ c: C, source, reader: new Near(conn, relayUrl), model: MODEL, tab, session: session.secretKey, share: 1, pricePerMCalls: PRICE, dailyMicro: 5n * U, onTrouble: (l) => errors.push(l) });
    assert.deepEqual([second.view().holders, second.view().seats], [1, SEATS]);
    const words = Math.ceil((FILM ? 360 : 200) / SEATS), t0 = Date.now();
    for (let w = 0; w < words; w++) {
      const x = quantBatch([Float64Array.from({ length: C.hidden }, (_, i) => Math.sin((i + 1) * (w + 1)))], C.hidden), jobs = mine.map((seat) => ({ seat, tok: 0 }));
      second.look.note(x, jobs, own.answer(x, jobs));
      if (FILM) await new Promise((go) => setTimeout(go, 95));
    }
    await second.look.done();
    const v = second.view();
    console.log(`the phone answered ${v.same} of ${v.asked} calls with the same bytes, in ${Date.now() - t0} ms`);
    assert.deepEqual([v.asked, v.same, v.caught], [words * SEATS, words * SEATS, 0]);
    await wait('worked', 40);
    if (FILM) return shot('4-picture');
    shot('4-earned');
    await wait('paid', 40); shot('5-paid');
    const got = BigInt((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(usdc, holder.publicKey))).value.amount);
    assert.equal(got, BigInt(words * SEATS) * 100n);
    console.log(`paid on chain: $${Number(got) / 1e6}; ${pieces} pieces read; pictures and the film in ${shots}`);
    assert.deepEqual(errors, []);
  } finally {
    await done();
    console.log('errors', errors.slice(0, 6), 'asked elsewhere', [...strange]);
    site.close(); stop();
    if (FILM) process.exit(0);
  }
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
