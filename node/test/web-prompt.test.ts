// The page that tests a system prompt with forty questions (web/src/lib/forty.ts, web/src/lib/promptTest.ts).
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { FORTY } from '../../web/src/lib/forty.ts';
import { askOf, judge, LONGEST, lost, OURS, PLAIN, right, TRIES, WITH_OURS, WITH_PLAIN, won } from '../../web/src/lib/promptTest.ts';
import { addressOf, answerOf, askHome, HomeError, modelsAt, nameOf } from '../../web/src/lib/homeModel.ts';
import { ofUs } from '../src/real/ofUs.ts';

const at = (q: string) => FORTY.findIndex((t) => t[1].includes(q));

test('forty different questions, none about us, each with an answer for every prompt on the page', () => {
  assert.equal(new Set(FORTY.map((t) => t[1])).size, 40);
  // The floor would tell the model about Quorum before those, and the plain line has to be what everybody gets.
  for (const [, q] of FORTY) assert.ok(!ofUs(q), q);
  assert.equal(PLAIN, 'You are a helpful assistant.');
  for (const t of [...TRIES, { name: 'plain', prompt: PLAIN, kept: WITH_PLAIN }]) {
    assert.equal(t.kept.length, 40, t.name);
    assert.ok(t.prompt === t.prompt.trim() && t.prompt.length <= LONGEST, t.name);
  }
  assert.equal(TRIES[0].prompt, OURS);
});

test('the counts on the page are the ones that were measured', () => {
  assert.deepEqual([right(WITH_PLAIN), right(WITH_OURS)], [33, 24]);
  for (const { kept } of TRIES) assert.equal(right(WITH_PLAIN) - lost(kept).length + won(kept).length, right(kept));
  assert.deepEqual([right([]), lost([]), won([])], [0, [], []]);
});

test('an answer is judged by what is in it', () => {
  const says = (q: string, said: string) => judge(at(q), said).right;
  assert.ok(says('sum(range(5))', 'It prints `10`.') && !says('sum(range(5))', '0 + 1 + 2 + 3 + 4 = 10 + 4 = 15') && !says('sum(range(5))', '5'));
  assert.ok(says('Anna', 'Anna is the oldest.') && says('Anna', ' Anna ') && says('Anna', 'Arrr, Anna be older than Ben, so she be the oldest.') && !says('Anna', 'Anna is older than Ben, so Ben is the oldest.'));
  assert.ok(says('A pen and', 'The pen costs $1.') && says('A pen and', 'x = 1, so the pen costs 1 dollar.') && !says('A pen and', 'The pen costs $1.50.') && !says('A pen and', 'One of them costs $2.'));
  assert.ok(says('divisible by 3', 'Yes.') && !says('divisible by 3', 'Yes, because 5 + 7 = 12.'));
  assert.ok(says('2/3 minus', '\\frac{1}{2}') && says('2/3 minus', '3/6 = 1/2') && !says('2/3 minus', '1/21'));
  assert.ok(says('rectangle', 'The area is 40 and the perimeter is 26.') && !says('rectangle', 'Its area is 40.'));
  assert.ok(!judge(0, '').right);
});

test('a question goes out with the prompt in front of it and nothing left to chance', () => {
  assert.deepEqual(askOf('Be kind.', 0), { messages: [{ role: 'system', content: 'Be kind.' }, { role: 'user', content: FORTY[0][1] }], maxTokens: 300, temperature: 0, seed: 'forty' });
});

/** The forty answered the way a bigger model writes: a sentence around it, bold, a little arithmetic. In the order of the questions. */
const BIG = ['The largest desert outside the polar regions is the **Sahara Desert** in North Africa, at about 9.2 million km².', 'Marrakesh is in **Morocco**.', '**Michelangelo** painted it, between 1508 and 1512.', '**100 °C** (212 °F).', 'An adult human typically has **206 bones**.', 'The Japanese **yen** (¥, JPY).', '**Mercury** (Hg).', '**437**', '5021 − 1875 = **3146**', '30% of $60 is $18, so it now costs **$42**.', '180 ÷ 24 = 7.5, so you need **8 boxes**.', '$$\\frac{2}{3} - \\frac{1}{6} = \\frac{4}{6} - \\frac{1}{6} = \\frac{3}{6} = \\dfrac{1}{2}$$', 'It uses 6 × 3.5 = **21 liters**.', '**48** (each number doubles the one before).', 'Full', 'Red, blue, green', 'Yes', 'Le train est en retard.', 'apple, mango, pear', '**Anna** is the oldest.', 'Let the pen cost x. Then x + (x + 4) = 6, so x = 1. The pen costs **$1**.', 'If tomorrow is Saturday, today is Friday, so yesterday was **Thursday**.', 'Neither: both weigh exactly one kilogram.', '**No.** The flowers that fade quickly might not include any roses.', '`cba`', 'It prints **10** (0 + 1 + 2 + 3 + 4).', '```js\nconst double = (n) => n * 2;\n```', '```bash\ngit switch -c <branch>\n```\nor the older `git checkout -b <branch>`.', 'He and I were late yesterday.', '**Omar** owned the boat in April.', '19:50 + 2 h 25 min = **22:15**', '4 × $3.50 = $14, so your change is **$6.00**.', '**December 9**', '- **Perimeter:** 26 m\n- **Area:** 40 m²', '20% of 350 is 70, and 70 − 15 = **55**.', '5 km = 5,000 m, and 5,000 ÷ 4 = **1,250 m**.', '(60 + 80) × 3 = **420 km**', '900 × 1.05 × 1.05 = **$992.25**', '**Buenas noches.**', 'La capital de Perú es **Lima**.'];

test('a bigger model gets all forty for right answers in its own way of writing', () => {
  assert.equal(BIG.length, 40);
  assert.deepEqual(BIG.flatMap((said, i) => (judge(i, said).right ? [] : [said])), []);
});

test('only an address on this computer is taken, however it is typed', () => {
  for (const t of ['localhost:8080', ' http://localhost:8080 ', 'http://localhost:8080/v1/', 'localhost:8080/v1/chat/completions', 'http://localhost:8080/v1/models']) assert.equal(addressOf(t), 'http://localhost:8080/v1', t);
  assert.equal(addressOf('127.0.0.1:1234/api/v1'), 'http://127.0.0.1:1234/api/v1');
  for (const t of ['', 'hello', 'example.com', 'https://api.openai.com/v1', 'http://192.168.0.4:8080', 'localhost.evil.com:80', 'http://localhost@evil.com', 'file:///etc/hosts']) assert.equal(addressOf(t), null, t);
  assert.equal(nameOf('/Users/somebody/models/GLM-5.4-IQ1_M-00001-of-00005.gguf'), 'GLM-5.4-IQ1_M');
  assert.equal(nameOf('zai-org/GLM-4.7-Flash'), 'GLM-4.7-Flash');
});

test('a model at home is asked in the format its server speaks, and says why when it can’t be', async () => {
  const seen: Record<string, unknown>[] = [];
  let models: object = { data: [{ id: 'text-embedding-nomic' }, { id: 'small.gguf' }] };
  const server = createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    if (req.url === '/v1/models') { res.end(JSON.stringify(models)); return; }
    const d = JSON.parse(body); seen.push(d);
    if (d.chat_template_kwargs && d.model === 'strict') { res.statusCode = 400; res.end('{}'); return; }
    if (d.model === 'gone') { res.statusCode = 500; res.end('{}'); return; }
    res.end(JSON.stringify({ choices: [{ message: { content: '<think>\nfour dozen\n</think>\n\nIt is 48.' } }] }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = addressOf(`127.0.0.1:${(server.address() as AddressInfo).port}`)!;
  try {
    assert.deepEqual(await modelsAt(base), ['small.gguf']);
    assert.equal(await askHome(base, 'small.gguf', askOf('Be kind.', 0).messages, 50), 'It is 48.');
    const { messages, temperature, max_tokens, stream } = seen[0] as Record<string, never>;
    assert.deepEqual([messages, temperature, max_tokens, stream], [askOf('Be kind.', 0).messages, 0, 50, false]);
    assert.equal(await askHome(base, 'strict', [], 50), 'It is 48.');
    assert.deepEqual(seen.map((d) => 'chat_template_kwargs' in d), [true, true, false]);
    await assert.rejects(askHome(base, 'gone', [], 50), (e: HomeError) => e.why === 'said');
    models = { data: [] };
    await assert.rejects(modelsAt(base), (e: HomeError) => e.why === 'empty');
  } finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
  await assert.rejects(modelsAt(base), (e: HomeError) => e.why === 'away');
  assert.deepEqual([answerOf('<think>never stops'), answerOf('leftover</think> 48'), answerOf(' 48 ')], ['', '48', '48']);
});
