// The key a machine with seats makes for its holder's apps, and what a floor lets it do.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import type { Out } from '../src/http.ts';
import { signer } from '../src/keys.ts';
import { Refused } from '../src/openai.ts';
import { GOOD_FOR, PASS_DAYS, SeatLane, keyText, makeKey, makePass, passText, readKey, readPass, today, type Held } from '../src/seat/key.ts';
import { randomChamber } from './random-moe.ts';

const DAY = 86_400_000, NOON = Date.UTC(2026, 11, 25, 12), machine = Keypair.generate(), name = machine.publicKey.toBase58(), sign = signer(machine.secretKey);
const make = (until?: number, by = sign) => makeKey(machine.publicKey.toBytes(), by, until);
const said = (code: string, status: number) => (e: unknown) => e instanceof Refused && e.status === status && e.code === code;

test('a key speaks for the machine that made it, for thirty days', async () => {
  const key = await make();
  assert.match(key, /^qrm_[1-9A-HJ-NP-Za-km-z]{130,140}$/);
  assert.deepEqual(readKey(key), { machine: name, until: today() + GOOD_FOR });
  assert.equal(readKey(key, Date.now() + (GOOD_FOR - 1) * DAY).machine, name);
  assert.throws(() => readKey(key, Date.now() + (GOOD_FOR + 1) * DAY), said('invalid_api_key', 401));
});

test('what the machine signs is words with a date, not a transaction', () => {
  assert.equal(new TextDecoder().decode(keyText('ABC', today(NOON))), 'Quorum seat key\nmachine ABC\nlast day 2026-12-25');
});

test('a key cut short, changed anywhere or signed by somebody else is refused', async () => {
  const key = await make(), bytes = bs58.decode(key.slice(4)), other = Keypair.generate();
  for (const bad of [key.slice(0, -3), `${key}1`, 'qrm_', 'qrm_0OIl', key.replace('qrm_', 'sk-_'), await make(undefined, signer(other.secretKey))]) assert.throws(() => readKey(bad), said('invalid_api_key', 401), bad);
  for (const at of [0, 31, 33, 34, 97]) {
    const b = Uint8Array.from(bytes); b[at] ^= 1;
    assert.throws(() => readKey(`qrm_${bs58.encode(b)}`), said('invalid_api_key', 401), `byte ${at}`);
  }
});

const lane = (held: Partial<Held> | null, now = () => NOON) => new SeatLane({ of: 1024, tokensADay: 1_024_000, now, held: (m) => (held && m === name ? { wallet: 'w', seats: 8, short: false, quietMs: null, ...held } : null) });
const nowhere: Out = { event: () => {}, end: () => {} };

test('eight seats of 1,024 are eight thousandths of a day, and asking uses it up until midnight', async () => {
  let now = NOON;
  const l = lane({}, () => now), p = l.read(`Bearer ${await make(today(NOON) + 3)}`)!;
  assert.equal(p.share, 8_000);
  assert.deepEqual(l.view(p), { wallet: 'w', friends: { asked: 0, used: 0 }, seats: 8, of: 1024, day: { tokens: 8_000, used: 0, left: 8_000, resets: '2026-12-26T00:00:00.000Z' }, goodUntil: '2026-12-29T00:00:00.000Z' });
  const say = (read: number, words: number) => { const out = l.count(p, nowhere); out.event('start', { promptTokens: read }); for (let i = 0; i < words; i++) out.event('token', { text: 'a', stop: i === words - 1 }); out.end(); };
  say(500, 101);
  assert.equal(l.view(p).day.used, 600);
  assert.ok(l.ahead(p));
  say(7_400, 1);
  assert.equal(l.view(p).day.left, 0);
  assert.ok(!l.ahead(p));
  now += DAY / 2;
  assert.ok(l.ahead(p));
  assert.equal(l.view(p).day.used, 0);
});

test('what an app read before is not counted again, and an answer that stops early counts what it said', async () => {
  const l = lane({}), p = l.read(`Bearer ${await make(today(NOON))}`)!, heard: string[] = [], out = l.count(p, { event: (n) => heard.push(n), end: () => heard.push('end') });
  out.event('start', { read: 100, known: 80 }); out.event('word', {}); out.end(); out.end();
  assert.equal(l.view(p).day.used, 21);
  assert.deepEqual(heard, ['start', 'word', 'end', 'end']);
});

test('no seat, too few tokens or seats closed for over a day are each said by name', async () => {
  const key = `Bearer ${await make(today(NOON))}`;
  assert.throws(() => lane(null).read(key), said('no_seat', 403));
  assert.throws(() => lane({ short: true }).read(key), said('no_seat', 403));
  assert.throws(() => lane({ quietMs: DAY + 1 }).read(key), said('seats_closed', 403));
  assert.equal(lane({ quietMs: DAY / 2 }).read(key)?.seats, 8);
  for (const none of [undefined, '', 'Bearer none', 'Bearer sk-abc', 'Basic qrm_abc']) assert.equal(lane(null).read(none), null);
});

const lend = (tokens: number, number = 1, until?: number, by = sign) => makePass(machine.publicKey.toBytes(), by, { tokens, number, until });

test('a pass says what it lends, lasts a week, and nobody but the machine can write one', async () => {
  const pass = await lend(2_050, 7), other = Keypair.generate();
  assert.match(pass, /^qrp_/);
  assert.deepEqual(readPass(pass), { machine: name, tokens: 2_000, number: 7, until: today() + PASS_DAYS });
  assert.equal(new TextDecoder().decode(passText('ABC', { tokens: 2_000, number: 7, until: today(NOON) })), 'Quorum seat pass\nmachine ABC\nlast day 2026-12-25\ntokens a day 2000\nnumber 7');
  assert.throws(() => readPass(pass, Date.now() + (PASS_DAYS + 1) * DAY), said('invalid_api_key', 401));
  const bytes = bs58.decode(pass.slice(4));
  for (const at of [0, 33, 34, 35, 37, 38, 101]) { const b = Uint8Array.from(bytes); b[at] ^= 1; assert.throws(() => readPass(`qrp_${bs58.encode(b)}`), said('invalid_api_key', 401), `byte ${at}`); }
  for (const bad of [pass.slice(0, -2), pass.replace('qrp_', 'qrm_'), await lend(2_000, 1, undefined, signer(other.secretKey))]) assert.throws(() => (bad.startsWith('qrm_') ? readKey(bad) : readPass(bad)), said('invalid_api_key', 401));
});

test('a friend goes first until the lent part is used, and it comes out of the holder\'s share', async () => {
  const l = lane({}), until = today(NOON), own = l.read(`Bearer ${await make(until)}`)!, [a, b] = await Promise.all([lend(500, 1, until), lend(9_900, 2, until)]), ann = l.read(`Bearer ${a}`)!, bob = l.read(`Bearer ${b}`)!;
  const use = (p: typeof own, tokens: number) => { const out = l.count(p, nowhere); out.event('start', { promptTokens: tokens }); out.end(); };
  assert.deepEqual([own.who, ann.who, bob.who], ['w', 'w/1', 'w/2']);
  assert.deepEqual(l.view(ann), { lent: true, seats: 8, of: 1024, day: { tokens: 500, used: 0, left: 500, resets: '2026-12-26T00:00:00.000Z' }, goodUntil: '2026-12-26T00:00:00.000Z' }, 'the wallet is not named');
  assert.equal(l.view(bob).day.tokens, 8_000, 'no more than the holder has');
  use(ann, 500);
  assert.deepEqual([l.ahead(ann), l.ahead(bob), l.ahead(own)], [false, true, true]);
  use(bob, 1_500);
  const v = l.view(own) as { friends: object; day: { used: number; left: number } };
  assert.deepEqual([v.friends, v.day.used, v.day.left], [{ asked: 2, used: 2_000 }, 2_000, 6_000]);
  use(own, 6_000);
  assert.deepEqual([l.ahead(bob), l.ahead(own), l.view(bob).day.left], [false, false, 0], 'when the holder is through, so are the friends');
});

test('two of a holder\'s questions go first at a time, and two of all the friends\'', async () => {
  const l = lane({}), until = today(NOON), own = l.read(`Bearer ${await make(until)}`)!, ann = l.read(`Bearer ${await lend(500, 1, until)}`)!;
  assert.ok(!l.full(own, [{ seat: 'w' }, { seat: 'w/1' }, { seat: 'w/2' }, {}]));
  assert.ok(l.full(own, [{ seat: 'w' }, { seat: 'w' }]));
  assert.ok(l.full(ann, [{ seat: 'w/2' }, { seat: 'w/3' }]));
  assert.ok(!l.full(ann, [{ seat: 'w' }, { seat: 'w' }, { seat: 'w2/1' }, { seat: 'w/3' }]));
});

let room: Awaited<ReturnType<typeof randomChamber>>;
before(async () => { room = await randomChamber(); });
after(async () => { await room.close(); });
const ask = (key?: string, more = {}) => fetch(`${room.url}/v1/chat/completions`, { method: 'POST', headers: key ? { authorization: `Bearer ${key}` } : {}, body: JSON.stringify({ messages: [{ role: 'user', content: 'hello chamber' }], max_tokens: 12, seed: 7, ...more }) });

test('on the floor, a holder\'s app is answered while others are turned away, and sees what is left', async () => {
  let held: Held | null = { wallet: 'holder', seats: 2, short: false, quietMs: null };
  (room.floor as unknown as { house: object }).house = { behind: (m: string) => (m === name ? held : null), look: { note: () => {}, done: async () => {} }, view: () => null, who: () => ({ holders: [] }), meet: async () => {}, close: () => {} };
  const key = await make(), mine = () => fetch(`${room.url}/v1/key`, { headers: { authorization: `Bearer ${key}` } });
  assert.equal((await fetch(`${room.url}/v1/key`)).status, 401);
  const fresh = (await (await mine()).json()) as { seats: number; day: { tokens: number; used: number } };
  assert.deepEqual([fresh.seats, fresh.day.used], [2, 0]);
  const usual = room.floor.atOnce;
  room.floor.atOnce = 4; // so a line forms
  const long = Array.from({ length: 6 }, () => ask(undefined, { max_tokens: 190 }));
  while (room.floor.active.length + room.floor.queue.length < 6) await new Promise((r) => setTimeout(r, 2));
  assert.equal((await ask()).status, 429, 'six other apps fill the line for apps');
  const r = await ask(key), got = (await r.json()) as { usage: { total_tokens: number } };
  assert.equal(r.status, 200);
  assert.equal(((await (await mine()).json()) as typeof fresh).day.used, got.usage.total_tokens);
  await Promise.all(long.map(async (l) => (await l).arrayBuffer()));
  room.floor.atOnce = usual;
  held = null;
  const gone = await ask(key);
  assert.equal(gone.status, 403);
  assert.equal(((await gone.json()) as { error: { code: string } }).error.code, 'no_seat');
  assert.equal((await ask('sk-anything')).status, 200, 'any other key is what it always was: nothing');
});
