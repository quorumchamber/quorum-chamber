import assert from 'node:assert/strict';
import type { ServerResponse } from 'node:http';
import { after, before, test } from 'node:test';
import { Keypair } from '@solana/web3.js';
import { chatOut, readAsk, Refused, responseOut } from '../src/openai.ts';
import { signer } from '../src/keys.ts';
import { makeKey } from '../src/seat/key.ts';
import { randomChamber } from './random-moe.ts';

let room: Awaited<ReturnType<typeof randomChamber>>;
before(async () => { room = await randomChamber(); });
after(async () => { await room.close(); });

const ASK = { model: 'random', messages: [{ role: 'user', content: 'hello chamber' }], max_tokens: 12, seed: 7 };
const ask = (body: unknown, signal?: AbortSignal) => fetch(`${room.url}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer anything' }, body: typeof body === 'string' ? body : JSON.stringify(body), signal });
/** The chunks of a stream, and whether it closed the way OpenAI's does. */
const chunks = (text: string) => { const lines = text.split('\n\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)); return { ended: lines.at(-1) === '[DONE]', all: lines.filter((l) => l !== '[DONE]').map((l) => JSON.parse(l)) }; };
const said = (all: any[]) => all.map((c) => c.choices?.[0]?.delta?.content ?? '').join('');
const native = async (body: object) => (await (await fetch(`${room.url}/v1/chat`, { method: 'POST', body: JSON.stringify(body) })).text()).trim().split('\n\n').map((e) => { const [a, b] = e.split('\n'); return { event: a.slice(7), data: JSON.parse(b.slice(6)) }; });

test('an app gets the words the page gets, whole or in pieces', async () => {
  const page = await native({ prompt: 'hello chamber', maxTokens: 12, seed: '7' }), words = page.filter((e) => e.event === 'token').map((e) => e.data.text).join(''), done = page.at(-1)!.data;
  const res = await ask(ASK), whole = await res.json();
  assert.equal(res.status, 200);
  assert.equal(whole.object, 'chat.completion'); assert.equal(whole.model, 'random'); assert.match(whole.id, /^chatcmpl-/);
  assert.deepEqual(whole.choices, [{ index: 0, message: { role: 'assistant', content: words }, finish_reason: 'length' }]);
  assert.deepEqual(whole.usage, { prompt_tokens: done.promptTokens, completion_tokens: 12, total_tokens: done.promptTokens + 12 });
  assert.equal(whole.quorum.fingerprint, done.fingerprint);
  assert.equal(whole.quorum.checked, whole.quorum.identical);
  assert.deepEqual(Object.keys(whole.quorum.seat_calls), ['seat-1', 'seat-2', 'seat-3']);
  assert.ok(Object.values(whole.quorum.seat_calls as Record<string, number>).every((n) => n > 0));

  const streamed = await ask({ ...ASK, stream: true, stream_options: { include_usage: true } });
  assert.match(streamed.headers.get('content-type')!, /^text\/event-stream/);
  const { ended, all } = chunks(await streamed.text());
  assert.ok(ended);
  assert.deepEqual(all[0].choices[0].delta, { role: 'assistant', content: '' });
  assert.equal(said(all), words);
  assert.equal(all.at(-2).choices[0].finish_reason, 'length');
  assert.deepEqual([all.at(-1).choices, all.at(-1).usage], [[], whole.usage]);
  assert.equal(new Set(all.map((c) => c.id)).size, 1);
});

test('an answer the model ended itself says so, and one that ran out of room says that', async () => {
  // Made-up weights stop when a word is drawn at random often enough, so words are drawn as evenly as the floor allows.
  const even = { temperature: 1.2 };
  let seed = 0, done: any;
  do done = (await native({ prompt: 'hello chamber', maxTokens: 150, seed: String(++seed), ...even })).at(-1)!.data; while (!done.stopped && seed < 40);
  assert.ok(done.stopped && done.tokens < 150, 'some seed has to reach the model\'s own stop');
  const whole = await (await ask({ ...ASK, ...even, max_tokens: 150, seed })).json();
  assert.equal(whole.choices[0].finish_reason, 'stop');
  assert.equal(whole.usage.completion_tokens, done.tokens - 1, 'the stop itself is not a word');
  const { all } = chunks(await (await ask({ ...ASK, ...even, max_tokens: 150, seed, stream: true })).text());
  assert.equal(all.at(-1).choices[0].finish_reason, 'stop');
  assert.equal((await (await ask({ ...ASK, ...even, max_tokens: done.tokens - 1, seed })).json()).choices[0].finish_reason, 'length');
});

test('an answer fills in the form an app asks for, however it is read, and nothing else is in it', async () => {
  const schema = { type: 'array', items: { type: 'object', properties: { name: { type: 'string', maxLength: 12 }, many: { type: 'integer' }, paid: { type: 'boolean' } } }, minItems: 2, maxItems: 4 };
  for (const [seed, temperature] of [[1, 0], [2, 1.2], [3, 1.2], [4, 1.2]]) {
    const wanted = { ...ASK, seed, temperature, max_tokens: 400, response_format: { type: 'json_schema', json_schema: { name: 'rows', strict: true, schema } } };
    const whole = await (await ask(wanted)).json(), text = whole.choices[0].message.content, rows = JSON.parse(text);
    assert.ok(rows.length >= 2 && rows.length <= 4, text);
    for (const r of rows) { assert.deepEqual(Object.keys(r), ['name', 'many', 'paid']); assert.ok(typeof r.name === 'string' && Number.isInteger(r.many) && typeof r.paid === 'boolean', text); }
    assert.equal(whole.choices[0].finish_reason, 'stop');
    const { all } = chunks(await (await ask({ ...wanted, stream: true })).text());
    assert.equal(said(all), text);
    // The page hears which words were given, and that they went through together.
    const page = await native({ messages: ASK.messages, seed: String(seed), temperature, maxTokens: 400, form: schema }), words = page.filter((e) => e.event === 'token').map((e) => e.data), done = page.at(-1)!.data;
    assert.equal(words.map((w) => w.text).join(''), text);
    assert.equal(done.given, whole.quorum.given); assert.equal(words.filter((w) => w.given).length, done.given);
    assert.ok(done.given > words.length / 3);
    assert.ok(words.filter((w) => w.pass[0] === 0).length < words.length / 1.5, 'fewer trips than tokens');
    assert.equal(done.fingerprint, whole.quorum.fingerprint);
  }
  const some = await (await ask({ ...ASK, seed: 9, temperature: 1.2, max_tokens: 80, response_format: { type: 'json_object' } })).json();
  assert.equal(typeof JSON.parse(some.choices[0].message.content), 'object');
});

test('an answer without room for all of it still closes its form, and says it was cut', async () => {
  const schema = { type: 'array', items: { type: 'object', properties: { name: { type: 'string' } } }, minItems: 20 };
  const whole = await (await ask({ ...ASK, max_tokens: 700, response_format: { type: 'json_schema', json_schema: { name: 'rows', schema } } })).json();
  assert.equal(JSON.parse(whole.choices[0].message.content).length, 20);
  assert.equal(whole.choices[0].finish_reason, 'length');
});

test('it lists the one model it has', async () => {
  const { data } = await (await fetch(`${room.url}/v1/models`)).json();
  assert.deepEqual(data.map((m: { id: string; object: string; owned_by: string }) => [m.id, m.object, m.owned_by]), [['random', 'model', 'none']]);
  assert.equal((await (await fetch(`${room.url}/v1/models/random`)).json()).id, 'random');
  assert.equal((await fetch(`${room.url}/v1/models/other`)).status, 404);
});

test('what it does not do is refused with the setting\'s name', async () => {
  const cases: [unknown, number, string | null, RegExp][] = [
    ['{', 400, null, /not JSON/], [{ ...ASK, model: 'gpt-5' }, 404, 'model', /the model here is random/], [{ model: 'random' }, 400, 'messages', /at least one/],
    [{ ...ASK, n: 2 }, 400, 'n', /not something/], [{ ...ASK, stop: ['x'] }, 400, 'stop', /not something/], [{ ...ASK, tools: [{ type: 'function' }] }, 400, 'tools', /not something/], [{ ...ASK, response_format: { type: 'grammar' } }, 400, 'response_format', /json_schema/],
    [{ ...ASK, response_format: { type: 'json_schema', json_schema: { name: 'x', schema: { type: 'string', pattern: 'a+' } } } }, 400, 'response_format', /pattern/], [{ ...ASK, max_tokens: 3, response_format: { type: 'json_schema', json_schema: { name: 'x', schema: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' } } } } } } }, 400, 'messages', /at least \d+ tokens/],
    [{ ...ASK, temperature: 'hot' }, 400, 'temperature', /from 0 to 2/], [{ ...ASK, max_tokens: 0 }, 400, 'max_tokens', /from 1/],
    [{ ...ASK, messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'x' } }] }] }, 400, 'messages', /text only/], [{ ...ASK, messages: [{ role: 'assistant', content: 'hi' }] }, 400, 'messages', /last message/],
    [{ ...ASK, messages: [{ role: 'user', content: 'long '.repeat(900) }] }, 400, 'messages', /keep it under 3400/],
  ];
  for (const [body, status, param, why] of cases) {
    const r = await ask(body), { error } = await r.json();
    assert.equal(r.status, status, error.message); assert.equal(error.param, param); assert.match(error.message, why);
  }
});

test('settings an app sends out of habit are fine', () => {
  const a = readAsk({ messages: [{ role: 'developer', content: 'Be brief.' }, { role: 'user', content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }], n: 1, stop: null, tools: [], tool_choice: 'auto', response_format: { type: 'text' }, frequency_penalty: 0, max_completion_tokens: 5, user: 'me' }, 'x');
  assert.deepEqual(a.turns, [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'ab' }]);
  assert.deepEqual([a.most, a.stream, a.usage, a.seed], [5, false, false, undefined]);
});

test('people on the page go before apps, a seventh app is turned away, and one who leaves frees the line', async () => {
  const { floor } = room, leave = new AbortController(), long = { ...ASK, max_tokens: 200, stream: true };
  const usual = floor.atOnce;
  floor.atOnce = 1; // so a line forms
  const one = ask(long, leave.signal).then((r) => r.text()).catch(() => 'left');
  while (!floor.active.length) await new Promise((r) => setTimeout(r, 2));
  const two = [1, 2, 3, 4, 5].map(() => ask(ASK));
  while (floor.queue.length < 5) await new Promise((r) => setTimeout(r, 2));
  const seven = await ask(ASK);
  assert.equal(seven.status, 429); assert.equal(seven.headers.get('retry-after'), '20'); assert.equal((await seven.json()).error.type, 'rate_limit_error');
  const person = native({ prompt: 'hello', maxTokens: 2 });
  while (floor.queue.length < 6) await new Promise((r) => setTimeout(r, 2));
  assert.deepEqual(floor.queue.map((j) => j.app ?? false), [false, true, true, true, true, true]);
  const first = floor.active[0];
  leave.abort();
  assert.equal(await one, 'left');
  assert.equal((await person).at(-1)!.event, 'done');
  assert.deepEqual((await Promise.all(two)).map((r) => r.status), [200, 200, 200, 200, 200]);
  assert.equal(first.gone, true);
  assert.equal(floor.active.length, 0); assert.equal(floor.queue.length, 0);
  floor.atOnce = usual;
});

test('someone who closes the page stops their answer', async () => {
  const { floor } = room, leave = new AbortController(), before = floor.served.chats;
  const one = fetch(`${room.url}/v1/chat`, { method: 'POST', body: JSON.stringify({ prompt: 'hello', maxTokens: 200 }), signal: leave.signal }).then((r) => r.text()).catch(() => 'left');
  while (!floor.active.length) await new Promise((r) => setTimeout(r, 2));
  leave.abort();
  assert.equal(await one, 'left');
  while (floor.active.length) await new Promise((r) => setTimeout(r, 2));
  assert.equal(floor.served.chats, before, 'the answer was not finished for nobody');
});

test('a page may call it from anywhere, with a key in the header', async () => {
  const r = await fetch(`${room.url}/v1/chat/completions`, { method: 'OPTIONS', headers: { origin: 'https://example.org', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type,x-stainless-os' } });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  assert.equal(r.headers.get('access-control-allow-headers'), 'authorization,content-type,x-stainless-os');
});

/** A reply that keeps what was written to it. */
function paper() {
  const kept: string[] = [], res = { destroyed: false, writableEnded: false, on() {}, setHeader() {}, writeHead(s: number) { kept.push(`#${s}`); }, write(b: string) { kept.push(b); }, end(b?: Buffer) { if (b) kept.push(b.toString()); this.writableEnded = true; } };
  return { res: res as unknown as ServerResponse, text: () => kept.join('') };
}
const word = (text: string) => ({ text, stop: false, by: { north: [1, 2] } });

test('words worked out again without a caught machine are sent once', () => {
  let quit = 0;
  const p = paper(), out = chatOut(p.res, 'm', { stream: true, usage: false }, () => quit++);
  out.event('start', { read: 3 });
  for (const w of ['a', 'b', 'c']) out.event('word', word(w));
  out.event('back', { words: 1, text: 'a' });
  for (const w of ['b', 'c', 'd']) out.event('word', word(w));
  out.event('done', { words: 4 }); out.end();
  const { ended, all } = chunks(p.text().replace('#200', ''));
  assert.ok(ended); assert.equal(said(all), 'abcd'); assert.equal(quit, 0);
  assert.equal(all.at(-1).quorum.seat_calls.north, 12);
});

test('if they come out different, a streaming app is told and nothing more is sent', () => {
  let quit = 0;
  const p = paper(), out = chatOut(p.res, 'm', { stream: true, usage: false }, () => quit++);
  for (const w of ['a', 'b']) out.event('word', word(w));
  out.event('back', { words: 1, text: 'a' });
  out.event('word', word('x')); out.event('word', word('y')); out.event('error', { message: 'the asker left' }); out.end();
  const { ended, all } = chunks(p.text().replace('#200', ''));
  assert.ok(!ended); assert.equal(said(all), 'ab'); assert.equal(quit, 1);
  assert.equal(all.at(-1).error.code, 'words_changed');
  // Whole answers have nothing to take back.
  const q = paper(), whole = chatOut(q.res, 'm', { stream: false, usage: false }, () => quit++);
  whole.event('start', { read: 3 }); for (const w of ['a', 'b']) whole.event('word', word(w));
  whole.event('back', { words: 1, text: 'a' }); whole.event('word', word('x')); whole.event('done', {}); whole.end();
  const v = JSON.parse(q.text().replace('#200', ''));
  assert.equal(v.choices[0].message.content, 'ax'); assert.deepEqual(v.usage, { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 });
});

test('an answer that breaks off is an error, not a short answer', () => {
  for (const stream of [true, false]) {
    const p = paper(), out = chatOut(p.res, 'm', { stream, usage: false }, () => {});
    out.event('word', word('a')); out.event('error', { message: 'seat-2: 500 http://10.0.0.4 said no' }); out.end();
    assert.match(p.text(), /please ask again/); assert.doesNotMatch(p.text(), /10\.0\.0|DONE/);
    if (!stream) assert.match(p.text(), /^#500/);
  }
  assert.throws(() => readAsk([], 'm'), Refused);
});

test('through the site, whose host sends blocks of 4 KB, every word still goes out by itself', async () => {
  const body = JSON.stringify({ messages: [{ role: 'user', content: 'hello chamber' }], stream: true, max_tokens: 8, seed: 5 });
  const post = async (path: string) => (await fetch(`${room.url}${path}`, { method: 'POST', body })).text(), plain = await post('/v1/chat/completions'), site = await post('/site/v1/chat/completions');
  const said = (t: string) => t.split('\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6)).choices?.[0]?.delta?.content ?? '').join('');
  assert.ok(said(plain).length > 0);
  assert.equal(said(site), said(plain));
  assert.ok(!plain.includes('\n:') && !plain.startsWith(':'));
  // Each piece is a comment and one data line, together no smaller than a block.
  const pieces = site.split(/(?<=data: [^\n]*\n\n)/);
  assert.equal(pieces.length, plain.split(/(?<=data: [^\n]*\n\n)/).length);
  for (const p of pieces.filter(Boolean)) assert.ok(Buffer.byteLength(p) >= 4096 && /^: +\n\ndata: /.test(p), p.slice(0, 40));
  assert.equal((await fetch(`${room.url}/site/v1/models`)).status, 200);
});

test('a holder who asks on the site goes first too, and a key that no longer counts waits like everybody', async () => {
  const own = Keypair.generate(), key = await makeKey(own.publicKey.toBytes(), signer(own.secretKey)), other = await makeKey(Keypair.generate().publicKey.toBytes(), signer(own.secretKey));
  const small = await randomChamber({ atOnce: 1, tokensADay: 6400 }), order: string[] = [];
  small.floor.house = { behind: (m: string) => (m === own.publicKey.toBase58() ? { wallet: 'W', seats: 4, short: false, quietMs: 0 } : null), who: () => null, view: () => null, meet: async () => {}, close: () => {}, look: {} } as never;
  const ask = async (who: string, maxTokens: number, bearer?: string) => {
    const r = await fetch(`${small.url}/v1/chat`, { method: 'POST', headers: bearer ? { authorization: `Bearer ${bearer}` } : {}, body: JSON.stringify({ prompt: 'hello chamber', maxTokens }) }), t = await r.text();
    order.push(who);
    return { status: r.status, start: JSON.parse(/event: start\ndata: (.*)/.exec(t)?.[1] ?? 'null'), done: JSON.parse(/event: done\ndata: (.*)/.exec(t)?.[1] ?? 'null') };
  };
  const waiting = async (n: number) => { while (small.floor.status().queue < n) await new Promise((ok) => setImmediate(ok)); };
  const first = ask('first', 120);
  await waiting(1);
  const stale = ask('stale', 3, other);
  await waiting(2);
  const holder = ask('holder', 3, key), [a, b, c] = await Promise.all([first, stale, holder]);
  assert.deepEqual(order, ['first', 'holder', 'stale']);
  assert.deepEqual([a.status, b.status, c.status], [200, 200, 200]);
  assert.deepEqual([a.start.seats, b.start.seats, c.start.seats], [undefined, undefined, 4]);
  const day = ((await (await fetch(`${small.url}/v1/key`, { headers: { authorization: `Bearer ${key}` } })).json()) as { day: { tokens: number; used: number } }).day;
  assert.deepEqual([day.tokens, day.used], [6400 * 4 / 64, c.start.promptTokens + c.done.tokens], 'and it is counted against the same share');
  await small.close();
});

/** The steps of a streamed response, each under its own name. */
const steps = (text: string) => text.split('\n\n').filter((l) => l.includes('data: ')).map((l) => { const [a, b] = l.split('\n').slice(-2), d = JSON.parse(b.slice(6)); assert.equal(a, `event: ${d.type}`); return d; });
const respond = (body: object) => fetch(`${room.url}/v1/responses`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'random', max_output_tokens: 12, ...body }) });

test('the newer format gets the same words, whole or step by step', async () => {
  const old = await (await ask({ ...ASK, temperature: 0 })).json(), text = old.choices[0].message.content, want = { input: 'hello chamber', temperature: 0 };
  const whole = await (await respond(want)).json();
  assert.equal(whole.object, 'response'); assert.match(whole.id, /^resp_/); assert.equal(whole.output.length, 1);
  assert.deepEqual(whole.output[0].content, [{ type: 'output_text', text, annotations: [], logprobs: [] }]);
  assert.deepEqual([whole.status, whole.incomplete_details, whole.output[0].status], ['incomplete', { reason: 'max_output_tokens' }, 'incomplete']);
  assert.deepEqual([whole.usage.input_tokens, whole.usage.output_tokens, whole.usage.total_tokens], [old.usage.prompt_tokens, 12, old.usage.total_tokens]);
  assert.equal(whole.quorum.fingerprint, old.quorum.fingerprint);

  const all = steps(await (await respond({ ...want, stream: true })).text());
  assert.deepEqual(all.map((s) => s.sequence_number), all.map((_, i) => i));
  assert.deepEqual(all.slice(0, 4).map((s) => s.type), ['response.created', 'response.in_progress', 'response.output_item.added', 'response.content_part.added']);
  assert.deepEqual(all.slice(-4).map((s) => s.type), ['response.output_text.done', 'response.content_part.done', 'response.output_item.done', 'response.incomplete']);
  assert.equal(all.filter((s) => s.type === 'response.output_text.delta').map((s) => s.delta).join(''), text);
  const { response } = all.at(-1);
  assert.equal(response.output[0].content[0].text, text); assert.equal(response.id, all[0].response.id); assert.equal(response.output[0].id, all[2].item.id);
});

test('it takes instructions, a talk so far and a form, and says what it doesn\'t do', async () => {
  const talk = [{ role: 'user', content: [{ type: 'input_text', text: 'hello' }] }, { type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'hi', annotations: [] }] }, { type: 'reasoning', id: 'rs_1', summary: [] }, { role: 'user', content: 'chamber' }];
  const a = await (await respond({ instructions: 'be brief', input: talk, temperature: 0 })).json(), b = await (await ask({ ...ASK, temperature: 0, messages: [{ role: 'system', content: 'be brief' }, { role: 'user', content: 'hello' }, { role: 'assistant', content: 'hi' }, { role: 'user', content: 'chamber' }] })).json();
  assert.equal(a.quorum.fingerprint, b.quorum.fingerprint); assert.equal(a.instructions, 'be brief');
  const schema = { type: 'object', properties: { ok: { type: 'boolean' }, n: { type: 'integer' } }, required: ['ok', 'n'], additionalProperties: false }, format = { type: 'json_schema', name: 'x', strict: true, schema };
  const form = await (await respond({ input: 'hello', max_output_tokens: 60, text: { format } })).json(), got = JSON.parse(form.output[0].content[0].text);
  assert.equal(form.status, 'completed'); assert.deepEqual([typeof got.ok, Number.isInteger(got.n)], ['boolean', true]); assert.deepEqual(form.text.format, format);
  for (const [body, status, param] of [
    [{ input: 'x', previous_response_id: 'resp_1' }, 400, 'previous_response_id'], [{ input: 'x', background: true }, 400, 'background'], [{ input: 'x', tools: [{ type: 'web_search' }] }, 400, 'tools'], [{}, 400, 'input'], [{ input: [] }, 400, 'input'],
    [{ input: [{ type: 'function_call_output', output: '1' }] }, 400, 'input'], [{ input: [{ role: 'user', content: [{ type: 'input_image', image_url: 'x' }] }] }, 400, 'input'], [{ input: 'x', max_output_tokens: 0 }, 400, 'max_output_tokens'],
    [{ input: 'x', model: 'gpt' }, 404, 'model'], [{ input: 'x', text: { format: { type: 'xml' } } }, 400, 'text.format'], [{ input: 'x', text: { format: { type: 'json_schema', name: 'x', schema: { type: 'string', pattern: 'a' } } } }, 400, 'text.format'],
  ] as const) {
    const res = await respond(body), { error } = await res.json();
    assert.deepEqual([res.status, error.param], [status, param], JSON.stringify(body)); assert.doesNotMatch(error.message, /messages needs|response_format|max_tokens/);
  }
});

test('an answer that breaks off in the newer format has failed', () => {
  const lines: string[] = [], res = { destroyed: false, writableEnded: false, on() {}, writeHead() {}, write: (l: string) => lines.push(l), end() {} } as unknown as ServerResponse;
  const out = responseOut(res, 'm', { stream: true, format: { type: 'text' }, told: null }, 0, () => {});
  out.event('start', { promptTokens: 3 }); out.event('token', { text: 'half' }); out.end();
  const all = steps(lines.join(''));
  assert.deepEqual(all.slice(-2).map((s) => s.type), ['response.output_text.delta', 'response.failed']); assert.equal(all.at(-1).response.error.code, 'server_error');
});
