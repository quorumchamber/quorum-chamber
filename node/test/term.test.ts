import assert from 'node:assert/strict';
import { get, type IncomingHttpHeaders } from 'node:http';
import { after, before, test } from 'node:test';
import { HOW, map, plain, questionIn, termOut, width, wrap } from '../src/real/term.ts';
import { C, randomChamber } from './random-moe.ts';

let room: Awaited<ReturnType<typeof randomChamber>>;
before(async () => { room = await randomChamber(); });
after(async () => { await room.close(); });

/** The few things a terminal does with what we send it. Anything else is an error. */
function screen(bytes: string, rows = 24): string[] {
  const lines = [''];
  let y = 0, x = 0, hidden = false;
  for (let i = 0; i < bytes.length; i++) {
    const ch = bytes[i];
    if (ch === '\x1b') {
      const m = /^\x1b\[(\?25|[\d;]*)([A-Za-z])/.exec(bytes.slice(i, i + 40));
      assert.ok(m, 'a whole escape sequence');
      i += m[0].length - 1;
      if (m[2] === 'A') { const up = Number(m[1] || 1); assert.ok(up < rows && y - up >= 0, 'never above what is still in view'); y -= up; }
      else if (m[2] === 'K') lines[y] = lines[y].slice(0, x);
      else if (m[2] === 'J') { lines[y] = lines[y].slice(0, x); lines.length = y + 1; }
      else if (m[1] === '?25') hidden = m[2] === 'l';
      else assert.equal(m[2], 'm');
    } else if (ch === '\n') { y++; x = 0; lines[y] ??= ''; }
    else if (ch === '\r') x = 0;
    else { lines[y] = (lines[y].padEnd(x).slice(0, x) + ch + lines[y].slice(x + 1)); x++; }
  }
  assert.ok(!hidden, 'the cursor is back at the end');
  return lines;
}

/** Node's own fetch says it is a browser, so this asks the way curl does. */
const curl = (path: string, headers: Record<string, string> = { accept: '*/*', 'user-agent': 'curl/8.7.1' }) => new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>((done, no) => {
  get(`${room.url}${path}`, { headers }, (r) => { let body = ''; r.setEncoding('utf8').on('data', (d) => (body += d)).on('end', () => done({ status: r.statusCode!, headers: r.headers, body })); }).on('error', no);
});

test('a question typed after /ask/ comes back as one drawing with the answer under it', async () => {
  // With random weights about one answer in fifty is the model's own stop and nothing else.
  let res = await curl('/ask/hello+chamber');
  for (let i = 0; i < 8 && /chose to say nothing/.test(res.body); i++) res = await curl('/ask/hello+chamber');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type']!, /^text\/event-stream/);
  const got = screen(res.body), seats = got.filter((l) => l.includes('▀'));
  assert.deepEqual(seats, Array(C.layers / 2).fill(`  ${'▀'.repeat(C.experts)}`), 'drawn once, not once a word');
  assert.match(got[1], /^ {2}random-moe, 64 experts\. Lit/);
  const foot = got.findIndex((l) => /tokens a second$/.test(l));
  assert.ok(foot > 0);
  const [, tokens, calls, used] = /([\d,]+) tokens, ([\d,]+) calls to the ([\d,]+) seats lit above/.exec(got[foot])!.map((v) => Number(v.replace(/,/g, '')));
  assert.equal(calls, tokens * C.layers * C.topK);
  assert.ok(used <= 64 && used >= C.layers * C.topK);
  assert.match(got[foot + 1], /every one the same$/);
  assert.ok(got.every((l) => width(l) <= 78));
});

test('browsers and whatever opens links for them go to the page, and cost no answer', async () => {
  const before = room.floor.served.chats;
  for (const h of [{ accept: 'text/html,*/*' }, { accept: 'image/*', 'sec-fetch-mode': 'no-cors' }]) {
    const res = await curl('/ask/hello', h as Record<string, string>);
    assert.equal(res.status, 302); assert.equal(res.headers.location, 'https://quorumchamber.com/live/');
  }
  assert.equal((await curl('/ask')).body, HOW);
  assert.equal((await curl('/asking')).status, 404);
  assert.equal(room.floor.served.chats, before);
});

test('ten terminals are answered or in line, one after the other, and an eleventh is told so', { timeout: 30_000 }, async () => {
  // A question the floor has read before can end without a single call, so this one is new.
  // The seats hold their answers until three were turned away: on a busy machine the first answer ends before the last question arrives.
  const chamber = room.floor.chamber!, ask = chamber.ask.bind(chamber), usual = room.floor.atOnce;
  room.floor.atOnce = 4; // so a line forms
  let open = () => {}, away = 0;
  const gate = new Promise<void>((ok) => (open = ok));
  chamber.ask = async (...a) => { await gate; return ask(...a); };
  const all = await Promise.all(Array.from({ length: 13 }, async () => { const r = await curl('/ask/something+nobody+asked+before'); if (r.status === 429 && ++away === 3) open(); return r; }));
  chamber.ask = ask;
  room.floor.atOnce = usual;
  assert.equal(all.filter((r) => r.status === 200).length, 10);
  assert.ok(all.some((r) => /You are next/.test(r.body)) && all.some((r) => /\d in line before you/.test(r.body)));
  all.forEach((r) => { if (r.status !== 200) { assert.equal(r.status, 429); assert.match(r.body, /Try again in a minute/); } });
  // Enough goes out before the first visible letter to get "in line" past whatever holds a short answer back.
  all.forEach((r) => { if (r.status === 200) assert.ok(r.body.startsWith('\x1b[0m'.repeat(4096))); });
  assert.equal((await curl('/ask/again')).status, 200);
});

test('an answer that is only the stop says so, and counts nothing', () => {
  let sent = '';
  const out = termOut({ writableEnded: false, destroyed: false, write: (s: string) => { sent += s; return true; }, end: () => undefined } as never, { name: 'm', layers: 4, experts: 16, topK: 4 });
  out.event('start', {}); out.event('prefill', { heat: Array(64).fill(1) }); out.event('done', { tokPerSec: 900, checked: 0, identical: 0 });
  const got = screen(sent);
  assert.match(got.join('\n'), /It read that and chose to say nothing\./);
  assert.doesNotMatch(got.join('\n'), /0 tokens|every one the same/);
});

test('nothing a stranger or the model writes can move the cursor', () => {
  assert.equal(plain('a\x1b[2Jb\x07\u202ec\x9b3A\r\nd\te'), 'a[2Jbc3A\nd e');
  assert.equal(questionIn('/ask/why+is%20the+sky%1b[31m+blue', new URLSearchParams()), 'why is the sky[31m blue');
  assert.equal(questionIn('/ask/100%+sure', new URLSearchParams()), '100% sure');
  assert.equal(questionIn('/ask', new URLSearchParams('q=hi')), 'hi');
  assert.equal(questionIn('/ask/' + 'a'.repeat(900), new URLSearchParams()).length, 400);
});

test('lines break between words, long words are cut, and wide letters count twice', () => {
  assert.deepEqual(wrap('one two three', 7), ['one two', 'three']);
  assert.deepEqual(wrap('abcdefghij', 4), ['abcd', 'efgh', 'ij']);
  assert.deepEqual(wrap('\ud558\ub298\uc740 \uc65c \ud30c\ub780\uac00', 6), ['\ud558\ub298\uc740', '\uc65c', '\ud30c\ub780\uac00']);
  assert.deepEqual(wrap('\n\na\n\n\nb'), ['a', 'b']);
  assert.ok(wrap('word '.repeat(80)).every((l) => width(l) <= 64));
});

test('a long answer never scrolls the map out from under itself, and is whole at the end', () => {
  let sent = '';
  const out = termOut({ writableEnded: false, destroyed: false, write: (s: string) => { sent += s; return true; }, end: () => undefined } as never, { name: 'm', layers: 16, experts: 64, topK: 8 });
  const e = Array.from({ length: 16 }, (_, l) => Array.from({ length: 8 }, (_, k) => (l + k * 7) % 64)), words = Array.from({ length: 90 }, (_, i) => `${i % 9 ? '' : '\n'}thing${i} `);
  out.event('queue', { position: 2 });
  out.event('start', {});
  words.forEach((text) => out.event('token', { text, e }));
  out.event('done', { tokens: 90, checked: 5, identical: 5, tokPerSec: 11 });
  const got = screen(sent, 22);
  assert.equal(got.filter((l) => l.includes('▀')).length, 8);
  assert.ok(!sent.slice(sent.indexOf('▀')).includes('in line'));
  for (let i = 0; i < 90; i++) assert.equal(got.filter((l) => l.split(' ').includes(`thing${i}`)).length, 1, `thing${i}`);
});

test('a seat is lit in its own place', () => {
  const rows = map(16, 64, (s) => (s === 3 * 64 + 10 ? 2 : 0));
  assert.equal(rows.length, 8);
  rows.forEach((r, i) => assert.equal(r.split('▀').length - 1, 64, `row ${i}`));
  assert.ok(!rows[0].includes('48;5;99')); assert.match(rows[1], /48;5;99m▀\x1b/);
});
