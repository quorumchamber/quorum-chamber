import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { merkleTree } from '../src/model/merkle.ts';
import { Guests, LONG_SEATS, MOST_SEATS, NEW_MS } from '../src/real/guests.ts';
import { MoeRuntime, moePrint, packMoeSeat } from '../src/real/holder.ts';
import { expertTensors, seatCount } from '../src/real/moe.ts';
import { width } from '../src/real/term.ts';
import { NoSeat, sitIn, type Heard, type Tally } from '../src/seat/guest.ts';
import { GuestScreen, lines, opening, seatsNamed, time } from '../src/seat/guest-screen.ts';
import { CARRIED, goodbye, lookAhead, sit } from '../src/seat/sit.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveFiles } from './published.ts';
import { moeSeatBytes } from '../src/real/holder.ts';
import { C, Random, randomChamber } from './random-moe.ts';

const TEXT = 'Marley was dead: to begin with. There is no doubt whatever about that.\n\nOld Marley was as dead as a door-nail. '.repeat(3);

/** A machine that made these seats out of the model's files and checked them, like a holder's. */
async function machine(seats: number[]) {
  const src = new Random(), packed = new Map<number, Uint8Array>();
  for (const s of seats) { const t = expertTensors(C, s); packed.set(s, packMoeSeat(await Promise.all([src.read(t.gate), src.read(t.up), src.read(t.down)]), C)); }
  const leaves = Array.from({ length: seatCount(C) }, (_, s) => (packed.has(s) ? moePrint(packed.get(s)!) : Buffer.alloc(32, s % 251))), tree = merkleTree(leaves);
  return MoeRuntime.load({ c: C, root: tree.root, seats, fetch: async (s) => ({ bytes: packed.get(s)!, proof: tree.proof(s) }) });
}

test('a computer sits down with nothing, on several seats, and answers the same bytes as the demo', async () => {
  const { floor, url, close } = await randomChamber({ book: { title: 'A book', text: TEXT, guestMs: 5 } });
  try {
    const stop = new AbortController(), heard: Heard[] = [];
    let seats: number[] = [], ready = 0, view: ReturnType<Guests['view']> | null = null;
    const t = await sitIn({
      floor: url, count: 3, signal: stop.signal, open: (s) => { seats = s; return machine(s); }, onReady: () => ready++,
      onWords: (w, x) => { heard.push(...w); if (x.answered >= 40) { view ??= floor.guests!.view(); stop.abort(); } },
    });
    assert.equal(new Set(seats).size, 3);
    assert.equal(ready, 1);
    assert.ok(t.answered >= 40 && t.answered === t.same, JSON.stringify(t));
    const { book, ...rest } = view!;
    assert.ok(book!.done > 0, 'their words get a color too');
    assert.deepEqual({ ...rest, sat: 0, answered: 0, same: 0 }, { title: 'A book', now: 1, computers: 1, seats: 3, sat: 0, answered: 0, same: 0, most: { people: 1, seats: 3 } });
    assert.ok(TEXT.repeat(4).includes(heard.slice(0, 30).map((h) => h.text).join('')));
    assert.ok(heard.some((h) => h.seat !== null) && heard.every((h) => h.seat === null || seats.includes(h.seat)));
  } finally { await close(); }
});

test('the command says how long the first right answer took, and starts on small things before Enter', async () => {
  const { url, close } = await randomChamber({ book: { title: 'A book', text: TEXT, guestMs: 5 } }), src = new Random(), prints: Buffer[] = [];
  for (let s = 0; s < seatCount(C); s++) { const t = expertTensors(C, s); prints.push(moePrint(packMoeSeat(await Promise.all([src.read(t.gate), src.read(t.up), src.read(t.down)]), C))); }
  const site = await serveFiles({ '/prints': Buffer.concat(prints) }), stop = new AbortController(), said: string[] = [];
  let asked = 0;
  const account = async () => { asked++; return { name: C.name, weightsRoot: merkleTree(prints).root, layers: C.layers, denseLayers: 0, experts: C.experts, expertBytes: moeSeatBytes(C) }; };
  const open = { dir: mkdtempSync(join(tmpdir(), 'quorum-sit-')), memory: 1e9, printsUrl: `${site.base}/prints`, demo: { c: C, source: src } };
  try {
    const ahead = lookAhead({ account, open }), from = Date.now();
    assert.equal(asked, 1);
    const t = await sit({ floor: url, count: 1, account, open, ahead, from, signal: stop.signal, out: { write: (s) => { said.push(s); if (s.startsWith('First right')) stop.abort(); } } });
    assert.ok(t.same >= 1);
    assert.equal(asked, 1, 'the root is read once');
    assert.match(said.join(''), /reading the weights, while a live AI reads A book\n[\s\S]*Checked against the root on Solana[\s\S]*First right answer \d+\.\d s after Enter\.\n/);
  } finally { stop.abort(); await site.close(); await close(); }
});

test('a line that breaks is made again, on the same seats, and the count goes on', async () => {
  const { floor, url, close } = await randomChamber({ book: { title: 'A book', text: TEXT, guestMs: 5 } });
  try {
    const stop = new AbortController(), asked: number[][] = [], away: string[] = [];
    let opened = 0, broke = 0;
    const join = floor.guests!.join.bind(floor.guests!);
    let end = () => {};
    floor.guests!.join = (out, wish) => { asked.push(wish?.seats ?? []); end = () => out.end(); return join(out, wish); };
    const t = await sitIn({ floor: url, count: 2, restMs: 10, signal: stop.signal, open: (s) => { opened++; return machine(s); }, onAway: (why) => away.push(why), onWords: (_, x) => { if (!broke && x.answered > 10) { broke = x.answered; end(); } if (broke && x.answered > broke + 20) stop.abort(); } });
    assert.equal(opened, 1, 'the weights are read once');
    assert.equal(asked.length, 2);
    assert.deepEqual([asked[0].length, asked[1].length], [0, 2]);
    assert.ok(away.length >= 1);
    assert.ok(t.answered > broke + 20 && t.same === t.answered, JSON.stringify(t));
  } finally { await close(); }
});

test('what can’t be had is said once, and weights that don’t arrive end it', async () => {
  const { url, close } = await randomChamber({ book: { title: 'A book', text: TEXT, guestMs: 5 } }), signal = new AbortController().signal;
  try {
    await assert.rejects(sitIn({ floor: url, seats: [seatCount(C)], open: machine, signal }), NoSeat);
    await assert.rejects(sitIn({ floor: url, count: 1, open: async () => { throw new Error('no such file'); }, signal }), /no such file/);
    for (const body of [{ count: MOST_SEATS + 1 }, { count: 0 }, { count: '2' }, { seats: [1, -1] }, { seats: Array.from({ length: MOST_SEATS + 1 }, (_, i) => i) }]) assert.equal((await fetch(`${url}/v1/sit`, { method: 'POST', body: JSON.stringify(body) })).status, 400);
  } finally { await close(); }
});

test('computers left on take turns, and somebody new is always served', async () => {
  let now = 0;
  const got = new Map<string, number>(), g = new Guests({
    title: 'B', tokens: Array.from({ length: 400 }, (_, i) => i), say: () => (t) => ` ${t}`, busy: () => false, seats: 100, everyMs: 1e9, clock: () => now, random: () => 0,
    read: async (_t, _f, note) => note({ q: Int16Array.of(1, 2), scale: Float64Array.of(0.5), t: 1, n: 2 }, [{ seat: 7, tok: 0 }], [Float32Array.of(1, 2)]),
  });
  const sit = (name: string) => g.join({ event: (e, d) => { if (e === 'read' && (d as { calls: unknown[] }).calls.length) got.set(name, (got.get(name) ?? 0) + 1); }, end: () => {} }, { seats: [7] });
  for (let i = 0; i < 20; i++) sit(`old ${i}`);
  await g.turn();
  assert.equal(got.size, 20, 'all of them are new at first');
  got.clear();
  now = NEW_MS + 1;
  sit('new');
  await g.turn();
  assert.equal(got.size, LONG_SEATS + 1);
  for (let i = 1; i < 20; i++) await g.turn();
  assert.equal(got.get('new'), 20);
  const old = [...got].filter(([k]) => k !== 'new').map(([, v]) => v);
  assert.equal(old.length, 20);
  assert.ok(Math.max(...old) - Math.min(...old) <= 1, old.join(' '));
  g.close();
});

const bare = (s: string) => s.replace(/\x1b\[[\d;?]*[A-Za-z]/g, '');
test('the screen keeps to the terminal it is in, and nothing in the book can move the cursor', () => {
  const heard: Heard[] = [{ text: 'Mar', seat: null }, { text: 'ley', seat: 402 }, { text: ' was', seat: null }, { text: '\x1b[2J dead', seat: null }, { text: '.\n\n', seat: null }, { text: 'Old', seat: 17 }];
  assert.deepEqual(lines(heard, 60, () => 99).map(bare), ['Marley was[2J dead.', '', 'Old']);
  assert.match(lines(heard, 60, () => 99)[0], /^\x1b\[1;38;5;99mMarley\x1b\[0m/);
  for (const [columns, rows] of [[120, 50], [80, 24], [60, 20], [30, 12]]) {
    const s = new GuestScreen({ write: () => {}, columns, rows }, { layers: 16, experts: 64 }), t: Tally = { answered: 1234, same: 1234, now: 3 };
    s.sat([402, 17, 9], 'A Christmas Carol');
    s.words(Array.from({ length: 400 }, (_, i) => ({ text: i % 3 ? ' word' : ' undertaker', seat: i % 5 ? null : 402 })), t);
    for (let i = 0; i < 60; i++) (s as unknown as { tick: () => void }).tick();
    const v = s.view();
    assert.ok(v.every((l) => width(bare(l)) <= columns), `${columns} columns: ${Math.max(...v.map((l) => width(bare(l))))}`);
    assert.ok(columns < 70 || v.length < rows, `${v.length} lines in ${rows} rows`);
    assert.match(bare(v.join('\n')), /Seat 402 and 2 more/);
  }
  assert.deepEqual([seatsNamed([1]), seatsNamed([1, 1023]), seatsNamed([5, 6, 7])], ['seat 1', 'seats 1 and 1,023', 'seat 5 and 2 more']);
  assert.deepEqual([time(400), time(45_000), time(240_000), time(9e6)], ['1 second', '45 seconds', '4 minutes', '2.5 hours']);
  assert.match(goodbye([402], { answered: 212, same: 212, now: 1 }, 240_000), /You sat for 4 minutes: 212 calls, every one the same to the byte\.[^]*npx quorumchamber join[^]*\/sit\/402\//);
});

test('the command is there, a script still gets the list, and the root it carries is the one the site has', async () => {
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url)), run = (...a: string[]) => spawnSync(process.execPath, ['--import', 'tsx', cli, ...a], { encoding: 'utf8', input: '' });
  const [none, bad] = [run(), run('sit', '--seats', '99')];
  assert.match(none.stdout, /quorum sit +work inside the live demo/);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /--seats is a whole number from 1 to 32/);
  const { ROOT } = await import('../../web/src/lib/sit.ts');
  assert.deepEqual(Buffer.from(CARRIED.weightsRoot), Buffer.from(ROOT));
});

test('the first screen breaks its lines between words, however narrow the window', () => {
  const says = 'Quorum 0.1.9. An open AI is reading a book out loud right now, and this computer can work inside it.', keys = [['Enter', 'take a seat: 12.6 MB to read, no wallet, nothing to sign'], ['h', 'every command']] as const;
  const words = (s: string) => s.split(/\s+/).filter(Boolean).join(' '), whole = words([says, ...keys.flat()].join(' '));
  for (const cols of [28, 40, 60, 70, 80, 120, 300]) {
    const rows = opening(says, keys, cols).split('\n');
    assert.ok(rows.every((r) => r.length < cols), `${cols}: ${JSON.stringify(rows)}`);
    assert.equal(words(rows.join(' ')), whole, String(cols));
    // A key's words stay in their own column under each other.
    assert.ok(rows.slice(rows.findIndex((r) => r.startsWith('  Enter'))).filter(Boolean).every((r) => /^ {2}(Enter {3}|h {7}| {8})\S/.test(r)), String(cols));
  }
  assert.equal(opening(says, keys, 120).split('\n').length, 6);
  assert.equal(opening(says, keys).split('\n')[1], '  Quorum 0.1.9. An open AI is reading a book out loud right now, and this');
});
