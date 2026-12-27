// How much of GLM-5.2 so much memory could hold, as a terminal shows it: the same sums as on the site.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { dots, fitsSays, HOW_FITS, share, sizesIn, sold } from '../src/fits.ts';

const lib = (f: string) => import(new URL(`../../web/src/lib/${f}.ts`, import.meta.url).href), bare = (s: string) => s.replace(/\x1b\[[\d;]*m/g, '');

test('the terminal and the site say the same', async () => {
  const { fits, MEMORY } = await lib('fits'), { held } = await lib('crew');
  for (const gb of [...MEMORY, 1, 36, 377, 2048]) { const a = share(gb), b = fits(gb); assert.deepEqual([a.alone, a.experts, a.like], [b.alone, b.seats, b.computers], `${gb} GB`); }
  const crew = [16, 24, 64], sum = held(crew.map((gb) => ({ gb, name: '' }))), says = bare(fitsSays(crew));
  assert.match(says, new RegExp(`3 computers with 104 GB could hold ${sum.seats.toLocaleString('en-US')} of GLM-5.2’s 19,200 experts\\.`));
  assert.match(says, new RegExp(`${sum.more} more with 16 GB each could hold the rest\\.`));
  assert.match(bare(fitsSays([16], true)), /This computer’s 16 GB could hold 854 of GLM-5\.2’s 19,200 experts\.\n {2}24 like it could hold them all\./);
  assert.match(bare(fitsSays([512])), /A computer’s 512 GB could hold all 19,200 experts of GLM-5\.2\./);
  assert.match(bare(fitsSays([256, 96, 16])), /1 more with 16 GB could hold the rest\./);
});

test('every expert has its dot, and it fits into eighty columns', () => {
  for (const said of [fitsSays([16]), fitsSays([16, 24, 64]), fitsSays(Array(64).fill(8)), fitsSays([2048])]) {
    const lines = bare(said).split('\n'), drawn = lines.filter((l) => l.includes('⣿'));
    assert.equal(drawn.join('').match(/⣿/g)!.length * 8, 19_200);
    assert.ok(lines.filter((l) => !l.includes('https://')).every((l) => [...l].length <= 80));
  }
  // The share that is lit is the share that is said, to a character.
  const lit = dots([854], 854).join('').match(/\x1b\[38;5;208m⣿+/g)!.join('').match(/⣿/g)!.length;
  assert.ok(Math.abs(lit * 8 - 854) <= 8, String(lit * 8));
});

test('memory in any words a system or a person has for it', () => {
  assert.deepEqual(sizesIn('16'), [16]);
  assert.deepEqual(sizesIn('16GB, 24 64gib'), [16, 24, 64]);
  assert.deepEqual(sizesIn('17179869184'), [16]);
  assert.equal(sold(16_262_876 * 1024), 16, 'Linux keeps a little for itself');
  assert.equal(sold(25_769_803_776), 24);
  assert.equal(sold(7.6 * 2 ** 30), 8);
  assert.equal(sold(52 * 2 ** 30), 52, 'a size nobody sells stays what it is');
  for (const bad of ['', 'lots', '0', '-8', '16;rm', '99999', '16,\x1b[2J', Array(65).fill('8').join(',')]) assert.equal(sizesIn(bad), null, bad);
  assert.match(HOW_FITS, /curl https:\/\/quorumchamber\.com\/fits\/16\n/);
});

test('the command reads nothing but how much memory there is', () => {
  const run = (...args: string[]) => bare(execFileSync(process.execPath, ['--import', 'tsx', new URL('../src/cli.ts', import.meta.url).pathname, 'fits', ...args], { encoding: 'utf8' }));
  assert.match(run(), /This computer’s [\d,]+ GB could hold/);
  assert.match(run('16', '24'), /2 computers with 40 GB could hold 2,137 of/);
  assert.throws(() => execFileSync(process.execPath, ['--import', 'tsx', new URL('../src/cli.ts', import.meta.url).pathname, 'fits', 'lots'], { stdio: 'pipe' }), /say memory in GB/);
});

test('from any terminal, and a browser goes to the page that adds friends', async () => {
  const { randomChamber } = await import('./random-moe.ts'), { get } = await import('node:http'), room = await randomChamber();
  const ask = (path: string, headers: Record<string, string> = {}) => new Promise<{ status: number; to?: string; text: string }>((done) => get(room.url + path, { headers: { 'user-agent': 'curl/8', ...headers } }, async (res) => { let text = ''; for await (const b of res) text += b; done({ status: res.statusCode!, to: res.headers.location, text }); }));
  try {
    const mac = await ask('/fits/17179869184');
    assert.equal(mac.status, 200); assert.match(bare(mac.text), /A computer’s 16 GB could hold 854/);
    assert.match(bare((await ask('/fits/16,24')).text), /2 computers with 40 GB/);
    const how = await ask('/fits'); assert.equal(how.status, 200); assert.equal(how.text, HOW_FITS);
    for (const bad of ['/fits/lots', '/fits/%E0%A4%A', '/fits/9%1b[2J']) { const r = await ask(bad); assert.doesNotMatch(r.text, /\x1b\[2J/); assert.match(r.text, /Say its memory in GB/, bad); }
    const page = await ask('/fits/16,24', { accept: 'text/html,*/*' });
    assert.equal(page.status, 302); assert.equal(page.to, 'https://quorumchamber.com/together/#16~24');
  } finally { await room.close(); }
});
