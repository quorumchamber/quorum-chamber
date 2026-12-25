// The key a machine with seats makes for its holder's apps, and what a floor lets it do.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import type { Out } from '../src/http.ts';
import { signer } from '../src/keys.ts';
import { Refused } from '../src/openai.ts';
import { GOOD_FOR, SeatLane, keyText, makeKey, readKey, today, type Held } from '../src/seat/key.ts';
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
  assert.deepEqual(l.view(p), { wallet: 'w', seats: 8, of: 1024, day: { tokens: 8_000, used: 0, left: 8_000, resets: '2026-12-26T00:00:00.000Z' }, goodUntil: '2026-12-29T00:00:00.000Z' });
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
  const long = [ask(undefined, { max_tokens: 190 }), ask(undefined, { max_tokens: 190 })];
  await new Promise((r) => setTimeout(r, 60));
  assert.equal((await ask()).status, 429, 'two other apps fill the line for apps');
  const r = await ask(key), got = (await r.json()) as { usage: { total_tokens: number } };
  assert.equal(r.status, 200);
  assert.equal(((await (await mine()).json()) as typeof fresh).day.used, got.usage.total_tokens);
  await Promise.all(long.map(async (l) => (await l).arrayBuffer()));
  held = null;
  const gone = await ask(key);
  assert.equal(gone.status, 403);
  assert.equal(((await gone.json()) as { error: { code: string } }).error.code, 'no_seat');
  assert.equal((await ask('sk-anything')).status, 200, 'any other key is what it always was: nothing');
});
