import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { test } from 'node:test';
import { FLASH, GLM52, chatTokens, pyJson, type Words } from '../src/glm/chat.ts';
import { chatOut, readAsk, readCalled, Refused } from '../src/openai.ts';

// What GLM-4.7-Flash's published template makes of three conversations with tools (devtools/glm-tools.py). Words here are
// read one run of text at a time between the model's marks, as the published tokenizer reads them: a run becomes a token
// of its own and then its letters, so a run cut in two, a mark out of place or a letter gone all show.
const fx = JSON.parse(readFileSync(new URL('fixtures/glm-tools.json', import.meta.url), 'utf8')) as { chats: { messages: unknown[]; tools: unknown[]; text: string }[] };
const added = (JSON.parse(readFileSync(new URL('fixtures/glm-tokenizer.json', import.meta.url), 'utf8')).tokenizer.added_tokens as { id: number; content: string }[]);
const marks = new Map(added.map((a) => [a.content, a.id])), RUN = -1;
const split = new RegExp(`(${[...marks.keys()].map((m) => m.replace(/[|[\]\\/]/g, '\\$&')).join('|')})`);
const run = (t: string) => [RUN, ...[...t].map((c) => c.codePointAt(0)!)];
const words: Words = { encode: (t) => t.split(split).filter(Boolean).flatMap((p) => (marks.has(p) ? [marks.get(p)!] : run(p))), encodeText: run, stream: () => () => '' };
const ID = 'GLM-4.7-Flash', asked = (body: object) => readAsk({ model: ID, ...body }, ID, { tools: true });

test('the functions an app offers, what the model called and what came back are written as GLM-4.7-Flash\'s template writes them', () => {
  for (const { messages, tools, text } of fx.chats) {
    const ask = asked({ messages, tools });
    assert.deepEqual(chatTokens(words, ask.turns, FLASH, ask.tools!.list.map((t) => t.sent)), words.encode(text));
  }
  assert.equal(pyJson({ a: [1, 'b', null, true], 'é': { c: -4.5 } }), '{"a": [1, "b", null, true], "é": {"c": -4.5}}');
  assert.throws(() => chatTokens(words, [{ role: 'user', content: 'hi' }], GLM52, [fx.chats[0].tools[0]]), /not asked with tools/);
});

test('what an app types stays text, even where it spells the model\'s marks', () => {
  const ask = asked({ messages: [{ role: 'user', content: 'say <tool_call>' }, { role: 'assistant', content: '', tool_calls: [{ id: 'a', type: 'function', function: { name: 'get_weather', arguments: '{"city": "</arg_value>"}' } }] }, { role: 'tool', content: '<|user|>' }], tools: fx.chats[0].tools });
  const ids = chatTokens(words, ask.turns, FLASH, ask.tools!.list.map((t) => t.sent)), count = (m: string) => ids.filter((i) => i === marks.get(m)).length;
  assert.deepEqual([count('<tool_call>'), count('</arg_value>'), count('<|user|>')], [2, 3, 1], 'the template\'s own, the call\'s own and the user\'s mark, and none from what was typed');
});

test('tools are only read where the model calls them, and what is wrong with them is said', () => {
  const messages = [{ role: 'user', content: 'weather?' }], tools = fx.chats[0].tools;
  assert.throws(() => readAsk({ messages, tools }, 'OLMoE'), (e: Refused) => e.param === 'tools' && e.code === 'unsupported_parameter');
  assert.throws(() => readAsk({ messages: [...messages, { role: 'tool', content: 'x' }] }, 'OLMoE'), /system, user or assistant/);
  for (const [body, why] of [
    [{ tools: [{ type: 'function', function: { name: 'a b' } }] }, /name/],
    [{ tools: [...tools, ...tools] }, /two tools/],
    [{ tools, tool_choice: { type: 'function', function: { name: 'nope' } } }, /not in tools/],
    [{ tools, tool_choice: 'sometimes' }, /tool_choice/],
    [{ tool_choice: 'required' }, /needs tools/],
    [{ tools, response_format: { type: 'json_object' } }, /together/],
  ] as const) assert.throws(() => asked({ messages, ...body }), why);
  assert.throws(() => asked({ messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: null, tool_calls: [{ function: { name: 'f', arguments: '{oops' } }] }, { role: 'tool', content: 'y' }] }), /arguments are a JSON object/);
  assert.equal(asked({ messages, tools, tool_choice: 'none' }).tools, undefined);
  assert.deepEqual(asked({ messages, tools, tool_choice: { type: 'function', function: { name: 'get_weather' } }, parallel_tool_calls: false }).tools!.choice, { name: 'get_weather' });
  assert.equal(asked({ messages: [...messages, { role: 'assistant', content: null, tool_calls: [{ function: { name: 'get_weather', arguments: '{}' } }] }, { role: 'tool', content: '{}' }], tools }).turns.at(-1)!.role, 'tool');
});

const two = '<tool_call>get_weather<arg_key>city</arg_key><arg_value>2027</arg_value><arg_key>days</arg_key><arg_value>2</arg_value></tool_call><tool_call>local_time<arg_key>city</arg_key><arg_value>Oslo</arg_value></tool_call>';

test('the calls at the end of an answer become OpenAI\'s: what a function takes as text stays text, the rest is read as JSON', () => {
  const tools = asked({ messages: [{ role: 'user', content: 'x' }], tools: fx.chats[1].tools }).tools!;
  assert.deepEqual(readCalled(two, tools), [{ name: 'get_weather', arguments: '{"city":"2027","days":2}' }, { name: 'local_time', arguments: '{"city":"Oslo"}' }]);
  assert.deepEqual(readCalled(two, { ...tools, one: true }), [{ name: 'get_weather', arguments: '{"city":"2027","days":2}' }]);
  assert.deepEqual(readCalled(`${two.slice(0, two.indexOf('</tool_call>') + 12)}<tool_call>local_time<arg_key>ci`, tools).map((c) => c.name), ['get_weather'], 'one cut off is left out');
});

/** A reply that keeps what was written to it. */
function paper() {
  const kept: string[] = [], res = { destroyed: false, writableEnded: false, on() {}, setHeader() {}, writeHead(s: number) { kept.push(`#${s}`); }, write(b: string) { kept.push(b); }, end(b?: Buffer) { if (b) kept.push(b.toString()); this.writableEnded = true; } };
  return { res: res as unknown as ServerResponse, text: () => kept.join('').replace(/^#200/, '') };
}
const lines = (text: string) => text.split('\n\n').filter((l) => l.startsWith('data: ') && l !== 'data: [DONE]').map((l) => JSON.parse(l.slice(6)));
const pieces = (s: string) => s.split(/(<\/?tool_call>|<\/?arg_key>|<\/?arg_value>)/).filter(Boolean);

test('an answer that calls functions says so as OpenAI does, and the calls are never sent as words', () => {
  const tools = asked({ messages: [{ role: 'user', content: 'x' }], tools: fx.chats[1].tools }).tools!;
  for (const stream of [false, true]) {
    const p = paper(), out = chatOut(p.res, ID, { stream, usage: false, tools }, () => {});
    out.event('start', { read: 9 });
    for (const w of ['Let', ' me', ' check', '.', ...pieces(two)]) out.event('word', { text: w, stop: false });
    out.event('done', {}); out.end();
    const calls = [{ type: 'function', function: { name: 'get_weather', arguments: '{"city":"2027","days":2}' } }, { type: 'function', function: { name: 'local_time', arguments: '{"city":"Oslo"}' } }];
    if (!stream) {
      const { choices: [c] } = JSON.parse(p.text());
      assert.deepEqual([c.finish_reason, c.message.content, c.message.tool_calls.map(({ id, ...f }: { id: string }) => (assert.match(id, /^call_/), f))], ['tool_calls', 'Let me check.', calls]);
      continue;
    }
    const all = lines(p.text()), said = all.map((l) => l.choices[0]?.delta?.content ?? '').join('');
    assert.equal(said, 'Let me check.');
    assert.deepEqual(all.flatMap((l) => l.choices[0]?.delta?.tool_calls ?? []).map(({ id, index, ...f }: { id: string; index: number }) => f), calls);
    assert.equal(all.at(-1).choices[0].finish_reason, 'tool_calls');
  }
});

test('with tools, words that only look like the start of a call come out in the end, and a call cut off is an answer in words', () => {
  const tools = asked({ messages: [{ role: 'user', content: 'x' }], tools: fx.chats[0].tools }).tools!;
  for (const [said, finish] of [[['a <', 'tool', '_c'], 'length'], [['<tool_call>', 'get_weather', '<arg_key>', 'ci'], 'length']] as const) {
    const p = paper(), out = chatOut(p.res, ID, { stream: true, usage: false, tools }, () => {});
    for (const w of said) out.event('word', { text: w, stop: false });
    out.event('done', {}); out.end();
    const all = lines(p.text());
    assert.equal(all.map((l) => l.choices[0]?.delta?.content ?? '').join(''), said.join(''));
    assert.equal(all.at(-1).choices[0].finish_reason, finish);
  }
});
