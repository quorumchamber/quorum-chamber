// The bot inside Telegram, against a stand-in for Telegram's side that keeps every message the way a chat would show it.
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import { emOf, linkOf } from '../src/real/again.ts';
import { historyOf } from '../src/real/history.ts';
import type { MoeConfig } from '../src/real/moe.ts';
import { secretOf, tame } from '../src/real/telegram.ts';
import { C, randomChamber } from './random-moe.ts';

const again = await import(new URL('../../web/src/lib/again.ts', import.meta.url).href);
/** As many seats as the live demo's model, so that seats can be found for people. */
const BIG: MoeConfig = { ...C, name: 'random-1024', layers: 16, experts: 64, topK: 8 };
const TOKEN = '123:not-a-real-token';
type Sent = { method: string; body: any; at: number };
let room: Awaited<ReturnType<typeof randomChamber>>, chat: Server, sent: Sent[] = [], refuse: ((s: Sent) => object | null) | null = null, ids = 0, updates = 0;

before(async () => {
  chat = createServer((req, res) => {
    let s = '';
    req.on('data', (d) => (s += d)).on('end', () => {
      const one = { method: req.url!.split('/').pop()!, body: JSON.parse(s), at: Date.now() };
      assert.ok(req.url!.startsWith(`/bot${TOKEN}/`));
      const no = refuse?.(one);
      if (!no) sent.push(one);
      res.writeHead(no ? (no as any).error_code : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(no ? { ok: false, ...no } : { ok: true, result: one.method === 'getMe' ? { username: 'quorum_test_bot' } : one.method === 'sendMessage' ? { message_id: ++ids } : true }));
    });
  });
  await new Promise<void>((r) => chat.listen(0, '127.0.0.1', r));
  room = await randomChamber({ c: BIG, telegram: { token: TOKEN, api: `http://127.0.0.1:${(chat.address() as AddressInfo).port}` } });
  Object.assign(room.floor.telegram!.o, { every: { private: 5, group: 5, inline: 5 } });
});
after(async () => { await room.close(); chat.closeAllConnections(); chat.close(); });
beforeEach(() => { sent = []; refuse = null; const t = room.floor.telegram as any; t.turns.clear(); t.told.clear(); });

const push = (u: object, secret = secretOf(TOKEN), update_id = ++updates) => fetch(`${room.url}/telegram`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret }, body: JSON.stringify({ update_id, ...u }) });
const said = (text: string, more: any = {}) => ({ message: { message_id: 40, date: Math.floor(Date.now() / 1000), chat: { id: 7, type: 'private' }, from: { id: 1, is_bot: false }, text, ...more } });
const group = (id = -100) => ({ chat: { id, type: 'supergroup' } });
/** Waits until nobody is being answered, and gives back the last text every message shows. */
async function shown(want = 1) {
  for (let i = 0; i < 600; i++) {
    const texts = sent.filter((s) => /sendMessage|editMessageText/.test(s.method));
    const by = new Map<unknown, any>();
    let id = ids - sent.filter((s) => s.method === 'sendMessage').length;
    for (const s of texts) by.set(s.method === 'sendMessage' ? ++id : s.body.message_id ?? s.body.inline_message_id, s.body);
    if (by.size >= want && room.floor.telegram!.view().now === 0) return [...by.values()];
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`no answer: ${JSON.stringify(sent).slice(0, 400)}`);
}
const quiet = () => new Promise((r) => setTimeout(r, 60));
/** The random model stops at once now and then, so it is asked until it has something to say. */
async function answered(ask: () => Promise<unknown>, want = 1) {
  for (let i = 0; i < 6; i++) {
    beforeAgain(); await ask();
    const got = await shown(want);
    if (!got.some((b) => /chose to say nothing/.test(b.text))) return got;
  }
  throw new Error('six empty answers in a row');
}
const beforeAgain = () => { sent = []; const t = room.floor.telegram as any; t.turns.clear(); t.told.clear(); };

test('somebody writes to it and the answer grows in one message, with a link that runs it again', async () => {
  const [m] = await answered(() => push(said('  why is\nthe sky blue?  ')));
  assert.equal(sent.filter((s) => s.method === 'sendMessage').length, 1);
  assert.match(m.text, /\n\n[\d,]+ calls to [\d,]+ of its 1,024 experts, \d+\.\d seconds\./);
  assert.deepEqual(m.link_preview_options, { is_disabled: true });
  const [run, own] = m.reply_markup.inline_keyboard[0], url = new URL(run.url);
  assert.deepEqual([run.text, own.text, own.switch_inline_query_current_chat], ['Run it again', 'Ask your own', '']);
  assert.equal(url.origin + url.pathname, 'https://quorumchamber.com/again/');
  // The site reads the link, and asking the floor what is in it brings the same fingerprint.
  const r = again.readLink(url.hash);
  assert.equal(r.q, 'why is the sky blue?');
  const res = await (await fetch(`${room.url}/v1/chat`, { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: r.q }], maxTokens: r.max, seed: r.seed }) })).text();
  assert.equal(JSON.parse(/event: done\ndata: (.*)/.exec(res)![1]).fingerprint, r.print);
  assert.match(m.reply_markup.inline_keyboard[1][0].url, /^https:\/\/quorumchamber\.com\/seat\/\?seat=\d{1,4}#claim$/);
});

test('its link is the one the site makes', () => {
  const words = 'Rayleigh scattering, mostly. It’s “blue” (more or less) \ud558\ub298 100%!'.split(' '), r = { q: 'why, 100% & more #1? \ud558\ub298', seed: 'aB-_9', max: 160, print: 'c2582214d7cfaccf31268ce0812b104f275df11d1e206ec9e9212a97548cf0d0' };
  assert.equal(linkOf({ ...r, words }), again.linkOf({ ...r, marks: again.marksOf(words, emOf), told: again.toldFor(r.q) }));
  const us = { ...r, q: 'what is Quorum?' };
  assert.equal(linkOf({ ...us, words }), again.linkOf({ ...us, marks: again.marksOf(words, emOf), told: again.toldFor(us.q) }));
  assert.equal(linkOf({ ...r, words: [] }), null);
  assert.equal(linkOf({ ...r, words: Array(201).fill('a') }), null);
});

test('in a group it answers /ask and nothing else', async () => {
  const talk = [said('hello everybody', group()), said('/ask@somebody_else_bot hi', group()), said('/ban x', group()), said('/ask hi', { ...group(), from: { id: 2, is_bot: true } }), said('/ask hi', { ...group(), via_bot: {} }), said('/ask hi', { ...group(), date: 1 }), said('/ask hi', { chat: { id: 5, type: 'channel' } })];
  for (const t of talk) assert.equal((await push(t)).status, 200);
  await quiet();
  assert.deepEqual(sent.filter((s) => s.method !== 'getMe'), []);
  const [m] = await answered(() => push(said('/ask@Quorum_Test_Bot why?', { ...group(), is_topic_message: true, message_thread_id: 9 })));
  const first = sent.find((s) => s.method === 'sendMessage')!.body;
  assert.deepEqual([first.chat_id, first.message_thread_id, first.reply_parameters], [-100, 9, { message_id: 40, allow_sending_without_reply: true }]);
  assert.match(m.text, /experts/);
  await push(said('/ask', group())); await quiet();
  assert.match(sent.at(-1)!.body.text, /^Write your question after it/);
});

test('a reply with /ask is about the message it answers', async () => {
  const [m] = await answered(() => push(said('/ask', { ...group(), reply_to_message: { text: 'gm\nthe sky is green' } })));
  assert.equal(again.readLink(new URL(m.reply_markup.inline_keyboard[0][0].url).hash).q, '"gm the sky is green" What do you say to that?');
  const [k] = await answered(() => push(said(`/ask ${'really '.repeat(80)}`, { ...group(), reply_to_message: { text: 'x'.repeat(2000) } })));
  const q = again.readLink(new URL(k.reply_markup.inline_keyboard[0][0].url).hash).q;
  assert.ok(q.length <= 400 && /…" really/.test(q), `${q.length}`);
});

test('in any other chat a typed question becomes a message, and the answer is written into it', async () => {
  await push({ inline_query: { id: 'i1', query: ' what is  a@b.com ' } }); await quiet();
  const offer = sent.at(-1)!; assert.equal(offer.method, 'answerInlineQuery');
  assert.equal(offer.body.results.length, 1);
  assert.ok(offer.body.results[0].reply_markup.inline_keyboard[0][0].url, 'without a button Telegram gives no way back to the message');
  assert.equal(room.floor.telegram!.view().now, 0);
  const [m] = await answered(() => push({ chosen_inline_result: { result_id: 'q', from: { id: 3 }, inline_message_id: 'AAA', query: ' what is  a@b.com ' } }));
  assert.ok(sent.filter((s) => s.method !== 'getMe').every((s) => s.method === 'editMessageText' && s.body.inline_message_id === 'AAA' && s.body.chat_id === undefined));
  const q = tame('what is a@b.com');
  assert.ok(m.text.startsWith(`${q}\n\n`)); assert.deepEqual(m.entities, [{ type: 'bold', offset: 0, length: q.length }]);
  await push({ inline_query: { id: 'i2', query: '' } }); await quiet();
  assert.equal(sent.at(-1)!.body.results.length, 3);
  const [e] = await answered(() => push({ chosen_inline_result: { result_id: 's1', from: { id: 3 }, inline_message_id: 'BBB', query: '' } }));
  assert.match(e.text, /^What is Solana, in two sentences\?\n\n/);
});

test('/which finds somebody a seat, and the same line finds the same one', async () => {
  const seat = async () => { const [m] = await answered(() => push(said('/which I bake bread at dawn', group()))); return m; };
  const a = await seat(), b = await seat();
  assert.match(a.text, /^You're seat [\d,]+\.\n\n/);
  assert.equal(a.text, b.text);
  assert.match(a.reply_markup.inline_keyboard[0][1].url, /\/which\/\d+\/$/);
  await push(said('/which', group())); await quiet();
  assert.match(sent.at(-1)!.body.text, /one line about yourself/);
});

test('nobody without the secret gets in, and an update that comes twice is answered once', async () => {
  for (const s of ['', 'x', secretOf('another token')]) assert.equal((await push(said('hi'), s)).status, 404);
  assert.equal((await fetch(`${room.url}/telegram`)).status, 404);
  await quiet(); assert.equal(sent.length, 0);
  const id = ++updates;
  await Promise.all([1, 2, 3].map(() => push(said('/start'), undefined, id))); await quiet();
  assert.equal(sent.filter((s) => s.method === 'sendMessage').length, 1);
  assert.match(sent.at(-1)!.body.text, /@quorum_test_bot/);
});

test('names and addresses in an answer lead nowhere', () => {
  assert.equal(tame('ask @durov at t.me/x or https://a.co, 3.5 e.g. ok. Yes'), 'ask @\u2060durov at t.\u2060me/x or https:\u2060//a.\u2060co, 3.5 e.\u2060g. ok. Yes');
  assert.equal(tame('a\u202eb\x1b[2J'), 'ab[2J');
});

test('one person gets six answers, is told once, and cannot make it talk after that', async () => {
  for (let i = 0; i < 6; i++) { await push(said(`question ${i}`)); await shown(i + 1); }
  for (let i = 0; i < 4; i++) await push(said('one more'));
  await quiet();
  const texts = sent.filter((s) => s.method === 'sendMessage');
  assert.equal(texts.length, 7);
  assert.match(texts.at(-1)!.body.text, /six questions in five minutes/);
  await push({ chosen_inline_result: { result_id: 'q', from: { id: 1 }, inline_message_id: 'CCC', query: 'and here?' } }); await quiet();
  assert.match(sent.at(-1)!.body.text, /^and here\?\n\nThat was a lot of questions/, 'a message that is already in a chat is never left hanging');
});

test('it slows down when Telegram asks it to, and the end still arrives', async () => {
  let held = 0;
  refuse = (s) => (s.method === 'editMessageText' && held++ < 2 ? { error_code: 429, description: 'Too Many Requests: retry after 1', parameters: { retry_after: 1 } } : null);
  const [m] = await answered(() => { held = 0; return push(said('why?')); });
  assert.match(m.text, /experts, /);
  // A button Telegram doesn't like costs the buttons and not the answer.
  refuse = (s) => (s.body.reply_markup && s.method === 'editMessageText' ? { error_code: 400, description: 'Bad Request: BUTTON_URL_INVALID' } : null);
  const [k] = await answered(() => push(said('why not?')));
  assert.match(k.text, /experts, /); assert.equal(k.reply_markup, undefined);
});

test('a message that was deleted, or a group it was thrown out of, stops the answer', async () => {
  const chats = room.floor.served.chats, answers = room.floor.telegram!.view().answers;
  const ch = room.floor.chamber!, ask = ch.ask.bind(ch);
  ch.ask = async (...a) => { await new Promise((r) => setTimeout(r, 2)); return ask(...a); };
  refuse = (s) => (s.method === 'sendMessage' ? { error_code: 403, description: 'Forbidden: bot was kicked from the supergroup chat' } : null);
  await push(said('/ask tell me a very long story about a lighthouse', group()));
  for (let i = 0; i < 400 && (room.floor.telegram!.view().now || room.floor.active.length); i++) await new Promise((r) => setTimeout(r, 10));
  ch.ask = ask;
  assert.equal(room.floor.active.length + room.floor.queue.length, 0);
  assert.ok(room.floor.served.chats <= chats + 1); assert.ok(room.floor.telegram!.view().answers <= answers + 1);
});

test('it says hello when it joins a group, counts groups, and a new version goes on counting', async () => {
  const t = room.floor.telegram!, was = t.view().groups, go = (a: string, b: string) => push({ my_chat_member: { chat: { id: -5, type: 'group' }, old_chat_member: { status: a }, new_chat_member: { status: b } } });
  await go('left', 'member'); await quiet();
  assert.match(sent.at(-1)!.body.text, /^Write \/ask and a question/);
  await go('member', 'administrator'); await quiet();
  assert.equal(sent.filter((s) => s.method === 'sendMessage').length, 1);
  assert.equal(t.view().groups, was + 1);
  const { telegram } = historyOf(room.floor.status() as never, null);
  assert.deepEqual(telegram, { answers: t.count.answers, seats: t.count.seats, groups: was + 1 });
  await go('administrator', 'kicked'); await quiet();
  assert.equal(t.view().groups, was);
});

test('a floor without a token has no such door', async () => {
  const plain = await randomChamber();
  try {
    assert.equal((await fetch(`${plain.url}/telegram`, { method: 'POST', body: '{}' })).status, 404);
    assert.equal((plain.floor.status() as any).telegram, null);
  } finally { await plain.close(); }
});
