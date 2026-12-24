// Asks this machine's graphics card for a seat's answers, through a browser, and holds them against the processor's, byte for byte.
//
//   npx tsx devtools/gpu.ts            made-up weights in GLM-5.2's shape, so nothing is downloaded
//   SOFT=1 npx tsx devtools/gpu.ts     the same on SwiftShader, a graphics card written in software: slow, but a second maker's arithmetic
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const soft = process.env.SOFT === '1', lib = fileURLToPath(new URL('../../web/src/lib', import.meta.url));
const engine = createRequire(process.env.PLAYWRIGHT ?? `${homedir()}/git/still/devtools/`)('playwright').chromium;
const here = createRequire(import.meta.url), esbuild = createRequire(here.resolve('tsx/package.json'))('esbuild');

const PAGE = `
import { Card } from '${lib}/gpu.ts';
import { TrialSeat, madeUpInput, madeUpSeat, print, runnable, squeeze } from '${lib}/trial.ts';
const HIDDEN = 6144, INTER = 2048;
window.go = async ({ soft, sizes }) => {
  const card = await Card.open(64, soft);
  if (!card) return { name: null };
  const errors = [];
  card.gpu.addEventListener('uncapturederror', (e) => errors.push(e.error.message.slice(0, 300)));
  const blob = madeUpSeat(), x = madeUpInput(), cpu = new TrialSeat(runnable().includes('dot') ? 'dot' : 'plain');
  // The same seat with every weight and scale as large as it goes, half of them negative.
  const big = blob.slice(), mat = (rows, cols) => (rows * cols) / 2 + (rows * cols * 2) / 64 + rows * 4;
  let at = 0;
  for (const [rows, cols] of [[INTER, HIDDEN], [INTER, HIDDEN], [HIDDEN, INTER]]) {
    const nw = (rows * cols) / 2;
    big.fill(0x77, at, at + nw / 2).fill(0x99, at + nw / 2, at + nw).fill(255, at + nw, at + nw + (rows * cols * 2) / 64);
    at += mat(rows, cols);
  }
  const inputs = Array.from({ length: 64 }, (_, k) => (k === 1 ? x.map(() => 1) : k === 2 ? x.map(() => -1) : k === 3 ? x.map(() => 0) : x.map((v, i) => (k ? v * Math.sin(i * k + k) : v))));
  let same = 0, asked = 0, first = '';
  for (const b of [blob, big]) {
    const seat = card.hold(b), held = cpu.hold(b), n = soft ? 8 : 64, got = await card.answer(seat, inputs.slice(0, n));
    first ||= await print(got[0]);
    for (let k = 0; k < n; k++) { const want = cpu.answer(held, inputs[k]); asked++; if (got[k].every((v, i) => Object.is(v, want[i]))) same++; }
  }
  const seat = card.hold(blob), speeds = [];
  for (const n of sizes) {
    const from = performance.now();
    let calls = 0;
    while (performance.now() - from < 1200) { await card.answer(seat, inputs.slice(0, n)); calls += n; }
    speeds.push([n, Math.round((calls / (performance.now() - from)) * 1000)]);
  }
  const held = cpu.hold(blob), from = performance.now();
  let calls = 0;
  while (performance.now() - from < 800) { cpu.answer(held, x); calls++; }
  return { name: card.name, first, same, asked, speeds, core: Math.round((calls / (performance.now() - from)) * 1000), errors };
};`;

async function main() {
  const { outputFiles } = await esbuild.build({ stdin: { contents: PAGE, loader: 'ts', resolveDir: lib }, bundle: true, write: false, format: 'esm' });
  const srv = createServer((q, r) => { r.setHeader('content-type', q.url === '/go.js' ? 'text/javascript' : 'text/html'); r.end(q.url === '/go.js' ? outputFiles[0].text : '<!doctype html><link rel=icon href=data:,><script type=module src=go.js></script>'); });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const browser = await engine.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu', ...(soft ? ['--use-webgpu-adapter=swiftshader'] : [])] });
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e: Error) => console.log(e.message));
    await page.goto(`http://127.0.0.1:${(srv.address() as { port: number }).port}/`);
    await page.waitForFunction(() => 'go' in globalThis);
    const r = await page.evaluate((a: unknown) => (globalThis as any).go(a), { soft, sizes: soft ? [8] : [1, 4, 16, 64] });
    assert.ok(r.name !== null, 'this browser has no graphics card to lend');
    console.log(`${r.name || 'a graphics card'}: ${r.same} of ${r.asked} answers the same bytes as the processor's, half of them from a seat as large as numbers go`);
    for (const [n, v] of r.speeds) console.log(`${String(n).padStart(3)} calls at once: ${v.toLocaleString('en-US')} a second`);
    console.log(`one core: ${r.core.toLocaleString('en-US')} a second`);
    assert.deepEqual(r.errors, []);
    assert.equal(r.same, r.asked);
    assert.equal(r.first, (await import(`${lib}/trial.ts`)).RIGHT, 'the print the site compares with');
  } finally {
    await browser.close();
    srv.close();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
