// `quorum mcp --wallet`: the MCP server an agent starts on its own computer, against a floor that stands in for ours.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { after, before, test } from 'node:test';
import { Keypair } from '@solana/web3.js';
import { handle, TOOLS } from '../src/mcp-local.ts';
import type { HomeAnswer } from '../src/real/home.ts';

let floor: Server, url = '';
const asked: unknown[] = [];
before(async () => {
  floor = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => {
      if (req.url === '/v1/chat/completions') {
        asked.push(JSON.parse(body));
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ model: 'OLMoE-1B-7B-0125-Instruct', choices: [{ message: { role: 'assistant', content: ' The answer is 42. ' } }], quorum: { seat_calls: { 'seat-1': 1200, 'seat-2': 1100, 'seat-3': 1300 }, checked: 40, identical: 40 } }));
      }
      res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'not here' } }));
    });
  });
  await new Promise<void>((done) => floor.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(floor.address() as { port: number }).port}`;
});
after(() => floor.close());

const wallet = Keypair.generate();
const call = (m: object) => handle({ jsonrpc: '2.0', ...m }, wallet, url, `${url}/v1`) as Promise<any>;

test('the handshake of the clients from before July 2026', async () => {
  const r = await call({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } });
  assert.equal(r.result.protocolVersion, '2025-06-18');
  assert.deepEqual(r.result.capabilities, { tools: {} });
  assert.equal(r.result.serverInfo.name, 'quorum');
  assert.match(r.result.instructions, /one cent/);
  assert.equal((await call({ id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } })).result.protocolVersion, '2025-11-25');
  assert.equal(await call({ method: 'notifications/initialized' }), null);
  assert.deepEqual((await call({ id: 3, method: 'ping' })).result, {});
});

test('three tools, and only buying spends anything', async () => {
  const { result } = await call({ id: 4, method: 'tools/list' });
  assert.deepEqual(result.tools.map((t: { name: string }) => t.name), ['ask_open_model', 'ask_at_home', 'buy_answer']);
  assert.equal(result.tools[0].annotations.readOnlyHint, true);
  assert.equal(result.tools[1].annotations.readOnlyHint, true);
  assert.equal(result.tools[2].annotations.readOnlyHint, false);
  assert.match(result.tools[1].description, /953 MB/);
  for (const t of TOOLS) assert.deepEqual(t.inputSchema.required, ['question']);
});

test('asking at home keeps the words here and runs one answer at a time', async () => {
  const seen: string[] = [];
  let running = 0, most = 0;
  const home = async (q: string): Promise<HomeAnswer> => {
    seen.push(q); most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 30));
    running--;
    return { text: ` Because of Rayleigh scattering (${q.length}). `, tokens: [1, 2, 3, 4], fingerprint: 'f12c80f970d211f4', ms: 5, traffic: { calls: 32, up: 7_560_000, down: 118_490_000, ms: 4 } };
  };
  const before = asked.length;
  const homeCall = (id: number, question: string) => handle({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'ask_at_home', arguments: { question } } }, wallet, url, `${url}/v1`, home) as Promise<any>;
  const [a, b] = await Promise.all([homeCall(30, ' Why is the sky blue? '), homeCall(31, 'And at sunset?')]);
  assert.equal(most, 1);
  assert.deepEqual(seen, ['Why is the sky blue?', 'And at sunset?']);
  assert.equal(asked.length, before);
  assert.equal(a.result.isError, false);
  assert.equal(a.result.content[0].text, 'Because of Rayleigh scattering (20).\n\n(OLMoE-1B-7B-0125-Instruct, run on this computer: 4 tokens. The question and the answer stayed here. The seats were sent 7.6 MB of numbers and sent back 118 MB.)');
  assert.match(b.result.content[0].text, /^Because of Rayleigh scattering \(14\)\./);
  const fails = await handle({ jsonrpc: '2.0', id: 32, method: 'tools/call', params: { name: 'ask_at_home', arguments: { question: 'x' } } }, wallet, url, `${url}/v1`, async () => { throw new Error('the live floor said 429: busy'); }) as any;
  assert.equal(fails.result.isError, true);
  assert.equal(fails.result.content[0].text, 'the live floor said 429: busy');
});

test('asking for free says how the answer was made', async () => {
  const { result } = await call({ id: 5, method: 'tools/call', params: { name: 'ask_open_model', arguments: { question: ' What is 6 times 7? ' } } });
  assert.equal(result.isError, false);
  assert.equal(result.content[0].text, 'The answer is 42.\n\n(OLMoE-1B-7B-0125-Instruct: 3,600 seat calls on 3 machines. 40 of 40 calls were worked out a second time and matched to the byte.)');
  assert.deepEqual(asked.at(-1), { messages: [{ role: 'user', content: 'What is 6 times 7?' }], max_tokens: 600 });
});

test('what goes wrong comes back as text the agent can read', async () => {
  const ask = (args: object) => call({ id: 6, method: 'tools/call', params: { name: 'ask_open_model', arguments: args } });
  assert.deepEqual((await ask({ question: '  ' })).result, { content: [{ type: 'text', text: '"question" is empty. Ask something.' }], isError: true });
  assert.match((await ask({ question: 'x'.repeat(4_001) })).result.content[0].text, /longer than 4000/);
  const shut = await call({ id: 7, method: 'tools/call', params: { name: 'buy_answer', arguments: { question: 'What is 6 times 7?' } } });
  assert.equal(shut.result.isError, true);
  assert.match(shut.result.content[0].text, /paid door is not open/);
  assert.equal((await call({ id: 8, method: 'tools/call', params: { name: 'sell_everything', arguments: {} } })).error.code, -32602);
  assert.equal((await call({ id: 9, method: 'resources/list' })).error.code, -32601);
});

test('the July 2026 revision: no handshake, and every answer says who answered', async () => {
  const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
  const d = await call({ id: 10, method: 'server/discover', params: { _meta: meta } });
  assert.deepEqual(d.result.supportedVersions[0], '2026-07-28');
  const l = await call({ id: 11, method: 'tools/list', params: { _meta: meta } });
  assert.equal(l.result.resultType, 'complete');
  assert.equal(l.result._meta['io.modelcontextprotocol/serverInfo'].name, 'quorum');
  const c = await call({ id: 12, method: 'tools/call', params: { _meta: meta, name: 'ask_open_model', arguments: { question: 'hi' } } });
  assert.equal(c.result.resultType, 'complete');
  assert.match(c.result.content[0].text, /^The answer is 42\./);
  assert.equal((await call({ id: 13, method: 'tools/list', params: { _meta: { ...meta, 'io.modelcontextprotocol/protocolVersion': '2030-01-01' } } })).error.code, -32022);
});

test('over stdin and stdout, as an agent starts it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'quorum-mcp-')), file = join(dir, 'id.json');
  writeFileSync(file, JSON.stringify(Array.from(wallet.secretKey)));
  const p = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'mcp', '--wallet', file], { env: { ...process.env, QUORUM_FLOOR: url, HOME: dir }, stdio: ['pipe', 'pipe', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => (err += d));
  const lines = createInterface({ input: p.stdout })[Symbol.asyncIterator]();
  const next = async () => JSON.parse((await lines.next()).value as string);
  p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '0' } } })}\n`);
  assert.equal((await next()).result.protocolVersion, '2025-11-25');
  p.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\nnot json\n');
  assert.equal((await next()).error.code, -32700);
  p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 'b', method: 'tools/call', params: { name: 'ask_open_model', arguments: { question: 'What is 6 times 7?' } } })}\n`);
  const got = await next();
  assert.equal(got.id, 'b');
  assert.match(got.result.content[0].text, /^The answer is 42\./);
  p.stdin.end();
  const code = await new Promise((done) => p.on('exit', done));
  assert.equal(code, 0);
  assert.match(err, new RegExp(`buying from ${wallet.publicKey.toBase58()}`));
});
