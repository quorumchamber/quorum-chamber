// `quorum mcp --wallet id.json`: Quorum as a tool for Claude Code, Cursor or any agent that runs an MCP server over stdin and stdout.
// The floor's own MCP at quorumchamber.com/mcp asks for free and holds no wallet. This one runs on your computer with your wallet,
// so the agent can also buy an answer for a cent of USDC, settled on Solana with the holders whose seats checked it.
import { createInterface } from 'node:readline';
import type { Keypair } from '@solana/web3.js';
import { VERSION } from './brand.ts';
import { answerAtHome, CALLER, floorDownload, mb } from './asking.ts';
import type { HomeAnswer } from './real/home.ts';
import { OLMOE } from './real/moe.ts';
import { askPaid } from './paying.ts';
import { API_URL, FLOOR_URL } from './seat/guest.ts';

/** The July 2026 revision says its version in every request and has no handshake. Older clients open with one, and get the version they ask for. */
const NOW = '2026-07-28', BEFORE = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const SAYS = 'io.modelcontextprotocol/protocolVersion', WHO = 'io.modelcontextprotocol/serverInfo';
const LONGEST = 4_000;

type Id = string | number;
export type Message = { jsonrpc?: '2.0'; id?: Id | null; method?: string; params?: Record<string, unknown> };

export const TOOLS = [
  {
    name: 'ask_open_model', title: 'Ask the open model',
    description: 'Asks the live Quorum model for free and says how the answer was made. Today that is OLMoE 7B, small and often wrong, with its 1,024 experts spread over several machines. GLM-5.2 is cut up the same way, into 19,200 seats.',
    inputSchema: { type: 'object', properties: { question: { type: 'string', maxLength: LONGEST, description: 'What to ask. Nothing is kept from one question to the next.' } }, required: ['question'], additionalProperties: false },
    annotations: { title: 'Ask the open model', readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'ask_at_home', title: 'Ask with the words kept on this computer',
    description: `Asks the same live model for free, but the half of it that reads the question and writes the answer runs on this computer. The seats on holders' machines are sent rows of numbers, one layer at a time, and never the words. The first call reads that half of the live demo model onto this computer once, ${mb(floorDownload(OLMOE))}, and keeps it. Slower than ask_open_model: each word is ${OLMOE.layers} trips to the live floor.`,
    inputSchema: { type: 'object', properties: { question: { type: 'string', maxLength: LONGEST, description: 'What to ask. It is not sent anywhere.' } }, required: ['question'], additionalProperties: false },
    annotations: { title: 'Ask with the words kept on this computer', readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'buy_answer', title: 'Buy an answer, settled on Solana',
    description: 'Spends one cent of USDC from the wallet this server was started with. The model answers first and the answer is sealed with a hash. Paying opens it, and in that same Solana transaction 90% of the cent goes to the holders whose seats checked that answer. Returns the answer, where the cent went and the transaction.',
    inputSchema: { type: 'object', properties: { question: { type: 'string', maxLength: LONGEST, description: 'What to ask' } }, required: ['question'], additionalProperties: false },
    annotations: { title: 'Buy an answer, settled on Solana', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
];

/** One free question to the live demo, with what it says about its own seats. */
export async function askFree(question: string, api = API_URL): Promise<string> {
  const res = await fetch(`${api}/chat/completions`, {
    method: 'POST', signal: AbortSignal.timeout(180_000),
    headers: { 'content-type': 'application/json', 'user-agent': `${CALLER} mcp` },
    body: JSON.stringify({ messages: [{ role: 'user', content: question }], max_tokens: 600 }),
  });
  const got = await res.json().catch(() => null) as {
    model?: string; choices?: { message: { content: string } }[]; error?: { message?: string };
    quorum?: { seat_calls?: Record<string, number>; checked?: number; identical?: number };
  } | null;
  if (!res.ok || !got?.choices) throw new Error(got?.error?.message ?? `the live demo said ${res.status}`);
  const answer = got.choices[0].message.content.trim(), q = got.quorum;
  if (!q?.seat_calls) return answer;
  const calls = Object.values(q.seat_calls).reduce((a, b) => a + b, 0), machines = Object.keys(q.seat_calls).length;
  const checked = q.checked === undefined ? '' : ` ${q.identical ?? 0} of ${q.checked} calls were worked out a second time and matched to the byte.`;
  return `${answer}\n\n(${got.model ?? 'The live model'}: ${calls.toLocaleString('en-US')} seat calls on ${machines} machines.${checked})`;
}

/** What a home answer says about itself. */
export const homeNote = (r: HomeAnswer) => `${r.text.trim()}\n\n(${OLMOE.repo.split('/')[1]}, run on this computer: ${r.tokens.length} tokens. The question and the answer stayed here. The seats were sent ${mb(r.traffic.up)} of numbers and sent back ${mb(r.traffic.down)}.)`;

/** One home answer at a time: each holds the floor in memory while it runs. */
let homeLine: Promise<unknown> = Promise.resolve();
const oneAtATime = <T>(job: () => Promise<T>): Promise<T> => { const run = homeLine.then(job); homeLine = run.catch(() => {}); return run; };

const answer = (id: Id, result: unknown) => ({ jsonrpc: '2.0' as const, id, result });
const fault = (id: Id | null, code: number, message: string) => ({ jsonrpc: '2.0' as const, id, error: { code, message } });
const text = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], isError });

/** One message, answered. A notification gets nothing back. */
const IS = { name: 'quorum', title: 'Quorum', version: VERSION };
const SAY = 'ask_open_model is free. ask_at_home is free too and keeps the question and the answer on this computer. buy_answer spends one cent of USDC from the wallet this server was started with, never more than five cents for an answer.';

export async function handle(m: Message, wallet: Keypair, floor = FLOOR_URL, api = API_URL, home: (q: string) => Promise<HomeAnswer> = answerAtHome) {
  if (m.id === undefined || m.id === null) return null;
  const p = m.params ?? {}, says = (p._meta as Record<string, unknown> | undefined)?.[SAYS];
  if (says !== undefined && says !== NOW) return fault(m.id, -32022, `this server speaks ${NOW}, or the handshake of ${BEFORE.join(', ')}`);
  const now = says === NOW, done = (v: object) => answer(m.id as Id, now ? { resultType: 'complete', ...v, _meta: { [WHO]: IS } } : v);
  switch (m.method) {
    case 'server/discover': return done({ supportedVersions: [NOW, ...BEFORE], capabilities: { tools: {} }, instructions: SAY });
    case 'initialize': {
      const asked = String(p.protocolVersion);
      return answer(m.id, { protocolVersion: BEFORE.includes(asked) ? asked : BEFORE[0], capabilities: { tools: {} }, serverInfo: IS, instructions: SAY });
    }
    case 'ping': return answer(m.id, {});
    case 'tools/list': return done({ tools: TOOLS });
    case 'tools/call': {
      const name = String(p.name ?? ''), args = (p.arguments ?? {}) as { question?: unknown };
      if (!TOOLS.some((t) => t.name === name)) return fault(m.id, -32602, `there is no tool called ${name}`);
      const question = typeof args.question === 'string' ? args.question.trim() : '';
      if (!question) return done(text('"question" is empty. Ask something.', true));
      if (question.length > LONGEST) return done(text(`"question" is longer than ${LONGEST} letters.`, true));
      try {
        if (name === 'ask_open_model') return done(text(await askFree(question, api)));
        if (name === 'ask_at_home') return done(text(homeNote(await oneAtATime(() => home(question)))));
        const lines: string[] = [];
        await askPaid(question, wallet, (l) => lines.push(l), floor);
        return done(text(lines.join('\n').trim()));
      } catch (e) {
        return done(text((e as Error).message, true));
      }
    }
    default: return fault(m.id, -32601, `there is no method called ${m.method}`);
  }
}

/** One message a line in on stdin, one answer a line out on stdout. Nothing else may be written to stdout. */
export async function serveMcp(wallet: Keypair, floor = FLOOR_URL, api = API_URL) {
  console.error(`quorum ${VERSION} MCP server on stdin and stdout, buying from ${wallet.publicKey.toBase58()}.`);
  const busy = new Set<Promise<void>>();
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    let m: Message;
    try { m = JSON.parse(line) as Message; } catch { process.stdout.write(`${JSON.stringify(fault(null, -32700, 'that line is not JSON'))}\n`); continue; }
    const job = handle(m, wallet, floor, api).then((out) => { if (out) process.stdout.write(`${JSON.stringify(out)}\n`); });
    busy.add(job); void job.finally(() => busy.delete(job));
  }
  await Promise.all(busy);
}
