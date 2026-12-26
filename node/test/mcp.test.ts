// The floor as a tool for agents: the July 2026 revision of MCP, the handshake from before it, and the three tools.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { after, before, test } from 'node:test';
import type { MoeConfig } from '../src/real/moe.ts';
import { C, randomChamber } from './random-moe.ts';

/** As many seats as the live demo's model, each of them tiny. */
const BIG: MoeConfig = { ...C, name: 'random-1024', layers: 16, experts: 64, topK: 8 };
let room: Awaited<ReturnType<typeof randomChamber>>;
before(async () => { room = await randomChamber({ c: BIG }); });
after(async () => { await room.close(); });

type Got = { status: number; headers: Record<string, string | string[] | undefined>; body: any };
const send = (method: string, body: unknown, headers: Record<string, string> = {}, onReq?: (r: ReturnType<typeof request>) => void) => new Promise<Got>((done, no) => {
  const r = request(`${room.url}/mcp`, { method, headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', ...headers } }, (res) => {
    let s = '';
    res.setEncoding('utf8').on('data', (d) => (s += d)).on('end', () => done({ status: res.statusCode!, headers: res.headers, body: s ? JSON.parse(s) : null }));
  }).on('error', no);
  onReq?.(r);
  r.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
});
const NOW = '2026-07-28';
const meta = { 'io.modelcontextprotocol/protocolVersion': NOW, 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '0' } };
const now = (method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  send('POST', { jsonrpc: '2.0', id: 7, method, params: { ...params, _meta: meta } }, { 'mcp-protocol-version': NOW, 'mcp-method': method, ...(params.name ? { 'mcp-name': String(params.name) } : {}), ...headers });
const old = (method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = { 'mcp-protocol-version': '2025-11-25' }) => send('POST', { jsonrpc: '2.0', id: 'a', method, params }, headers);
const use = async (name: string, args: object) => { const { status, body } = await now('tools/call', { name, arguments: args }); assert.equal(status, 200); return body.result as { isError: boolean; content: { type: string; text: string }[] }; };

test('a client of today finds out what is here and uses it, with no handshake', async () => {
  const d = await now('server/discover');
  assert.equal(d.status, 200);
  assert.equal(d.body.id, 7);
  assert.deepEqual([d.body.result.resultType, d.body.result.supportedVersions, d.body.result.capabilities, d.body.result.cacheScope], ['complete', [NOW, '2025-11-25', '2025-06-18'], { tools: {} }, 'public']);
  assert.equal(d.body.result._meta['io.modelcontextprotocol/serverInfo'].name, 'quorum');
  const { result } = (await now('tools/list')).body;
  assert.deepEqual(result.tools.map((t: { name: string }) => t.name), ['which_seat', 'ask_open_model', 'look_at_seat']);
  assert.ok(result.resultType === 'complete' && result.ttlMs > 0 && result.cacheScope === 'public');
  for (const t of result.tools) {
    assert.ok(t.annotations.readOnlyHint && !t.annotations.destructiveHint && t.inputSchema.additionalProperties === false && t.run === undefined);
    for (const k of t.inputSchema.required) assert.ok(t.inputSchema.properties[k].description, `${t.name}.${k} says what it is`);
  }
});

test('a client from last year shakes hands first and gets last year\u2019s answers', async () => {
  for (const [asked, given] of [['2025-11-25', '2025-11-25'], ['2025-06-18', '2025-06-18'], ['2024-11-05', '2025-11-25'], [undefined, '2025-11-25']]) {
    const r = await old('initialize', { protocolVersion: asked, capabilities: {}, clientInfo: { name: 'x', version: '1' } }, {});
    assert.equal(r.body.result.protocolVersion, given);
    assert.equal(r.body.result.serverInfo.name, 'quorum');
    assert.equal(r.headers['mcp-session-id'], undefined);
  }
  const told = await send('POST', { jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.deepEqual([told.status, told.body], [202, null]);
  assert.deepEqual((await old('ping')).body, { jsonrpc: '2.0', id: 'a', result: {} });
  const list = (await old('tools/list')).body.result;
  assert.equal(list.tools.length, 3);
  assert.equal(list.resultType, undefined);
  assert.equal((await old('tools/list', {}, {})).body.result.tools.length, 3, 'and without the header');
  const lost = await old('resources/list');
  assert.deepEqual([lost.status, lost.body.error.code], [200, -32601], 'a 404 would tell it that its session is gone');
});

test('what the protocol wants refused is refused, with its code', async () => {
  const bad = async (p: Promise<Got>, status: number, code: number) => { const r = await p; assert.deepEqual([r.status, r.body.error.code], [status, code], JSON.stringify(r.body)); return r.body.error; };
  await bad(now('tools/list', {}, { 'mcp-protocol-version': '2025-11-25' }), 400, -32020);
  await bad(now('tools/list', {}, { 'mcp-method': 'tools/call' }), 400, -32020);
  await bad(now('tools/call', { name: 'look_at_seat', arguments: { seat: 1 } }, { 'mcp-name': 'which_seat' }), 400, -32020);
  await bad(now('resources/list'), 404, -32601);
  await bad(now('tools/call', { name: 'rm', arguments: {} }), 200, -32602);
  const future = await bad(send('POST', { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { ...meta, 'io.modelcontextprotocol/protocolVersion': '2030-01-01' } } }, { 'mcp-protocol-version': '2030-01-01', 'mcp-method': 'tools/list' }), 400, -32022);
  assert.deepEqual([future.data.supported[0], future.data.requested], [NOW, '2030-01-01']);
  await bad(old('tools/list', {}, { 'mcp-protocol-version': '1999-01-01' }), 400, -32022);
  await bad(old('tools/list', {}, { 'mcp-protocol-version': NOW }), 400, -32602);
  await bad(send('POST', { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': NOW } } }, { 'mcp-protocol-version': NOW, 'mcp-method': 'tools/list' }), 400, -32602);
  await bad(send('POST', '{'), 400, -32700);
  await bad(send('POST', []), 400, -32600);
  await bad(send('POST', { jsonrpc: '2.0', id: {}, method: 'ping' }), 400, -32600);
  for (const m of ['GET', 'DELETE']) { const r = await send(m, undefined); assert.deepEqual([r.status, r.headers.allow], [405, 'POST']); }
  const person = await send('GET', undefined, { accept: 'text/html' });
  assert.deepEqual([person.status, person.headers.location], [302, 'https://quorumchamber.com/agents/']);
});

test('which_seat: the same line, the same seat, and the seat the page would give', async () => {
  const a = await use('which_seat', { line: "I'm a dentist" }), b = await use('which_seat', { line: ' I\u2019m a dentist. ' });
  assert.equal(a.isError, false);
  assert.deepEqual(a, b);
  const [head, said, why, about, friend] = a.content[0].text.split('\n'), seat = Number(/^Seat ([\d,]+) of 1,024\.$/.exec(head)![1].replace(',', ''));
  assert.match(said, /^The model said: "/);
  assert.match(why, /for \d+ of that answer's \d+ tokens\..*that seat works on (under 1|\d+)% of the tokens\.$/);
  assert.match(about, new RegExp(`Its page: https://quorumchamber\\.com/seat/\\?seat=${seat}#claim$`));
  assert.match(friend, new RegExp(`/which/\\?friend=${seat}$`));
});

test('ask_open_model answers and says how the answer was made', async () => {
  const { isError, content: [{ text }] } = await use('ask_open_model', { question: 'hello there', max_tokens: 12 });
  assert.equal(isError, false);
  const [, tokens, calls, used] = /\(random-1024, ([\d,]+) tokens at [\d.]+ a second\. ([\d,]+) calls went to ([\d,]+) of its 1,024 seats, on 3 machines\./.exec(text)!.map((v) => Number(v.replace(/,/g, '')));
  assert.ok(tokens >= 1 && tokens <= 12);
  assert.equal(calls, tokens * 128);
  assert.ok(used >= 128 && used <= calls);
});

test('look_at_seat reads the count and costs no answer', async () => {
  const chats = room.floor.served.chats, { content: [{ text }] } = await use('look_at_seat', { seat: 1011 });
  assert.match(text, /^Seat 1,011: expert 52 of 64 in layer 16 of 16\.\n.*\nOf twelve subjects we tried, the model calls it most for money\./);
  assert.equal(room.floor.served.chats, chats);
});

test('an agent that sends something wrong hears what to change', async () => {
  for (const [name, args, says] of [
    ['which_seat', {}, /"line" is some text/], ['which_seat', { line: 'x'.repeat(141) }, /141 characters and there is room for 140/], ['which_seat', { line: 4 }, /some text/],
    ['ask_open_model', { question: 'hi', max_tokens: 9000 }, /from 1 to 600/], ['ask_open_model', { question: ' ' }, /some text/],
    ['look_at_seat', { seat: 1024 }, /from 0 to 1,023/], ['look_at_seat', { seat: '4' }, /whole number/], ['look_at_seat', { seat: -1 }, /whole number/],
  ] as const) {
    const r = await use(name, args);
    assert.equal(r.isError, true, name);
    assert.match(r.content[0].text, says);
  }
});

test('agents wait in line like other apps, six at a time, and one that leaves is taken out', async () => {
  const ask = (onReq?: (r: ReturnType<typeof request>) => void) => {
    const params = { name: 'ask_open_model', arguments: { question: 'tell me something long', max_tokens: 200 } };
    return send('POST', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { ...params, _meta: meta } }, { 'mcp-protocol-version': NOW, 'mcp-method': 'tools/call', 'mcp-name': 'ask_open_model' }, onReq);
  };
  const nine = await Promise.all(Array.from({ length: 9 }, () => ask())), said = nine.map((r) => r.body.result);
  assert.ok(said.filter((r) => !r.isError).length >= 6);
  for (const r of said.filter((x) => x.isError)) assert.match(r.content[0].text, /six apps are already in line/);
  let mine: ReturnType<typeof request>;
  const gone = ask((r) => { mine = r; }).then(() => 'answered', () => 'left');
  await new Promise((r) => setTimeout(r, 5));
  mine!.destroy();
  assert.equal(await gone, 'left');
  for (let i = 0; i < 200 && room.floor.status().queue; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(room.floor.status().queue, 0);
  assert.equal((await use('ask_open_model', { question: 'still there?', max_tokens: 4 })).isError, false);
});

test('a model without the measured seats has no which_seat', async () => {
  const { agents } = await import('../src/real/agent.ts');
  const small = agents({ model: 'x', layers: 4, experts: 16, topK: 4, machines: () => 1, ask: () => () => {}, calls: () => [], held: () => null }, '1');
  assert.deepEqual(small.tools.map((t) => t.name), ['ask_open_model', 'look_at_seat']);
});

test('the page and the floor pick a seat with the same code and the same numbers', () => {
  const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
  assert.equal(read('node/src/real/which.ts'), read('web/src/lib/which.ts'));
  assert.equal(read('node/src/real/data/which.json'), read('web/src/data/which.json'));
  assert.equal(read('node/src/real/data/subjects.json'), read('web/public/olmoe.subjects.json'));
});
