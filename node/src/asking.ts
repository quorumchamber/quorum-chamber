// `quorum ask "why is the sky blue"`: the live demo from a terminal, with nothing to set up. Its seats light up while it answers.
// What comes in through a pipe is what it is asked about: quorum ask "who signed it" < contract.txt
import { fstatSync } from 'node:fs';
import { CLI, VERSION } from './brand.ts';
import { API_URL, FLOOR_URL } from './seat/guest.ts';

/** Letters of a question that fit into an address. A longer one is sent the way apps do it. */
const IN_ADDRESS = 400, MOST = 16 << 20;
/** Who is calling. Our own checks say so, and are left out of what the demo counts. */
export const CALLER = `quorum/${VERSION}${process.env.QUORUM_CHECK ? ' quorum-check' : ''}`;

/**
 * What was piped or redirected into this command, or nothing: a screen, /dev/null, a closed input. A program that runs this one,
 * an agent for example, often leaves a pipe open and never writes to it, so one that stays empty for `wait` is none.
 */
export async function piped(wait = 2_000): Promise<string | null> {
  const from = process.stdin;
  if (from.isTTY) return null;
  try { const s = fstatSync(0); if (!s.isFile() && !s.isFIFO() && !s.isSocket()) return null; } catch { return null; }
  const all: Buffer[] = [];
  let long = 0;
  await new Promise<void>((done) => {
    const late = setTimeout(done, wait);
    from.on('data', (b: Buffer) => { clearTimeout(late); all.push(b); if ((long += b.length) > MOST) done(); });
    for (const end of ['end', 'error', 'close']) from.on(end, () => { clearTimeout(late); done(); });
  });
  // Nothing more is read, and an open pipe keeps nobody here.
  from.removeAllListeners('data'); from.pause(); (from as { unref?: () => void }).unref?.();
  const text = Buffer.concat(all).toString('utf8');
  return text.trim() ? text : null;
}

/** What stands in front of our server takes some texts for an attack, a piece of SQL above all, and answers with a page of its own. */
export const stopped = (res: Response, said = '') => (res.status === 403 && !/^\s*\{/.test(said) ? 'the network in front of our server took that text for an attack and stopped it. It does that with some pieces of SQL. Ask in other words' : null);

/** One question to the live demo, and its answer on `out`: drawn with the seats at work on a screen, the bare words anywhere else. */
export async function askLive(question: string, text: string | null, out: NodeJS.WriteStream = process.stdout, signal?: AbortSignal): Promise<void> {
  const headers = { 'user-agent': CALLER }, late = AbortSignal.timeout(180_000), o = { headers, signal: signal ? AbortSignal.any([signal, late]) : late };
  const call = (url: string, init: RequestInit = {}) => fetch(url, { ...o, ...init, headers: { ...headers, ...init.headers } }).catch((e: Error) => { throw signal?.aborted ? e : new Error('the live demo cannot be reached right now'); });
  if (text !== null || (out.isTTY && question.length <= IN_ADDRESS)) {
    const res = await call(`${FLOOR_URL}/ask/${encodeURIComponent(question)}`, text === null ? {} : { method: 'PUT', body: text, headers: { 'content-type': 'text/plain' } });
    if (!res.ok || !res.body) { const said = (await res.text()).trim(); throw new Error(stopped(res, said) ?? (said || `the live demo said ${res.status}`)); }
    for await (const b of res.body as unknown as AsyncIterable<Uint8Array>) out.write(b);
    return;
  }
  const res = await call(`${API_URL}/chat/completions`, { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: question }], max_tokens: 600 }), headers: { 'content-type': 'application/json', authorization: `Bearer ${CLI}` } });
  const said = await res.json().catch(() => null) as { choices?: { message: { content: string } }[]; error?: { message?: string } } | null;
  if (!res.ok || !said?.choices) throw new Error(said?.error?.message ?? stopped(res) ?? `the live demo said ${res.status}`);
  out.write(`${said.choices[0].message.content.trim()}\n`);
}
