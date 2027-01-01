// ask_glm: the floor's agents reach GLM-4.7-Flash on its own server in OpenAI's chat format, and say so when it can't answer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agents } from '../src/real/agent.ts';
import { Sorry } from '../src/mcp.ts';

const room = { model: 'x', layers: 4, experts: 16, topK: 4, machines: () => 1, ask: () => () => {}, calls: () => [], held: () => null };
const answering = (status: number, body: unknown, seen: { url?: string; body?: any } = {}) =>
  (async (url: string | URL | Request, init?: RequestInit) => {
    seen.url = String(url); seen.body = JSON.parse(String(init?.body));
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
const glm = (f: typeof fetch) => ({ url: 'https://glm.example/site/v1', model: 'GLM-4.7-Flash', seats: 2944, fetch: f });
const ignore = () => {};

test('without a GLM server there is no ask_glm, and with one it sits between asking and looking', () => {
  assert.deepEqual(agents(room, '1').tools.map((t) => t.name), ['ask_open_model', 'look_at_seat']);
  const a = agents(room, '1', glm(answering(200, {})));
  assert.deepEqual(a.tools.map((t) => t.name), ['ask_open_model', 'ask_glm', 'look_at_seat']);
  assert.match(a.instructions, /ask_glm, which reaches GLM-4\.7-Flash/);
});

test('ask_glm sends the question in OpenAI\'s format and gives back the answer with where it came from', async () => {
  const seen: { url?: string; body?: any } = {};
  const tool = agents(room, '1', glm(answering(200, { choices: [{ message: { content: ' Mercury. ' } }], usage: { completion_tokens: 3 } }, seen))).tools.find((t) => t.name === 'ask_glm')!;
  const said = await tool.run({ question: '  Name one planet.  ' }, ignore);
  assert.equal(seen.url, 'https://glm.example/site/v1/chat/completions');
  assert.deepEqual(seen.body, { model: 'GLM-4.7-Flash', messages: [{ role: 'user', content: 'Name one planet.' }], max_tokens: 400 });
  assert.match(said, /^Mercury\.\n\n\(GLM-4\.7-Flash, 3 tokens in \d+\.\d seconds, from 2,944 seats on one Quorum server\./);
});

test('ask_glm says plainly when the server is busy, resting or sends nothing', async () => {
  const run = (f: typeof fetch, args: Record<string, unknown> = { question: 'hi' }) => agents(room, '1', glm(f)).tools.find((t) => t.name === 'ask_glm')!.run(args as never, ignore);
  await assert.rejects(run(answering(429, {})), (e) => e instanceof Sorry && /as many as it can/.test(e.message));
  await assert.rejects(run(answering(503, {})), (e) => e instanceof Sorry && /resting/.test(e.message));
  await assert.rejects(run(answering(200, { choices: [] })), (e) => e instanceof Sorry && /empty/.test(e.message));
  await assert.rejects(run((async () => { throw new Error('down'); }) as typeof fetch), (e) => e instanceof Sorry && /in time/.test(e.message));
  await assert.rejects(run(answering(200, {}), { question: 'hi', max_tokens: 0 }), (e) => e instanceof Sorry && /max_tokens/.test(e.message));
  await assert.rejects(run(answering(200, {}), { question: '   ' }), (e) => e instanceof Sorry);
});
