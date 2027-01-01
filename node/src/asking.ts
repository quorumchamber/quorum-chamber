// `quorum ask "why is the sky blue"`: the live demo from a terminal, with nothing to set up. Its seats light up while it answers.
// What comes in through a pipe is what it is asked about: quorum ask "who signed it" < contract.txt
import { existsSync, fstatSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { availableParallelism, homedir } from 'node:os';
import { join } from 'node:path';
import { CLI, HOME_DIR, VERSION } from './brand.ts';
import { KeptSource, askHome, type HomeAnswer } from './real/home.ts';
import { kvDim, OLMOE, type MoeConfig } from './real/moe.ts';
import { HubSource } from './real/source.ts';
import { termOut } from './real/term.ts';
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

/** Bytes of the floor's own weights as they are published: the words in and out, and how each layer reads them and picks its seats. */
export const floorDownload = (c: MoeConfig) => 2 * c.hidden * (2 * c.vocab + c.layers * (2 * c.heads * c.headDim + 2 * kvDim(c) + c.experts + 2) + 1);
export const mb = (b: number) => `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`;
/** Where the floor of a model is kept on this computer once it has been read. */
const homeFloor = (c: MoeConfig) => join(HOME_DIR, 'floor', `${c.repo.replace('/', '--')}@${c.revision.slice(0, 7)}`);

/** The same as `ask --home`, with nothing written anywhere: for a program that wants the words back, an agent's tool for one. */
export function answerAtHome(question: string, signal?: AbortSignal): Promise<HomeAnswer> {
  const c = OLMOE;
  return askHome({ question, floor: FLOOR_URL, c, signal, threads: Math.min(4, availableParallelism()), source: new KeptSource(new HubSource(c.repo, c.revision), homeFloor(c)) });
}
const grey = (s: string) => `\x1b[38;5;245m${s}\x1b[0m`;

/**
 * `quorum ask --home "why is the sky blue"`: the floor runs on this computer. Its weights are read here once and kept, the question
 * is read and the answer written here, and the live floor is sent only what each layer hands its experts, rows of numbers, the same
 * thing every seat is sent. Its seats' answers come back the same way.
 */
export async function askAtHome(question: string, out: NodeJS.WriteStream = process.stdout, signal?: AbortSignal): Promise<void> {
  const c = OLMOE, dir = homeFloor(c), shown = dir.replace(homedir(), '~');
  const kept = existsSync(join(dir, 'lm_head.weight.bin')), screen = out.isTTY;
  out.write(`\n  ${grey(kept ? `The floor is on this computer already: ${shown}` : `Reading the floor onto this computer once, ${mb(floorDownload(c))}, to keep in ${shown}`)}\n`);
  out.write(`  ${grey(`Each word is ${c.layers} trips to the live floor, one a layer: slower than asking it there`)}\n`);
  const res = { write: (s: string) => out.write(s), writableEnded: false, destroyed: false, end: () => {} } as unknown as ServerResponse;
  const drawn = screen ? termOut(res, c, true, (d) => [
    'Your question and the answer stayed on this computer',
    `The seats got ${mb(d.traffic.up)} of numbers from it and sent back ${mb(d.traffic.down)}`,
  ]) : undefined;
  const r = await askHome({
    question, floor: FLOOR_URL, c, signal, threads: Math.min(4, availableParallelism()), out: drawn,
    source: new KeptSource(new HubSource(c.repo, c.revision), dir),
    onLoad: (step) => { if (screen) out.write(`\r  ${grey(`floor: ${step}`)}\x1b[K`); },
  });
  if (!screen) out.write(`${r.text.trim()}\n`);
}

/** Where GLM-4.7-Flash answers: a bigger open GLM model than the live demo's, cut into 2,944 seats, on a server of its own. */
export const GLM_URL = (process.env.QUORUM_GLM_URL ?? 'https://quorumchamber.com/glm/v1').replace(/\/$/, '');
const GLM = { model: 'GLM-4.7-Flash', seats: 2944, layers: 46, per: 64 };

// How bright a seat is drawn, against the seat this answer called most: dark where it never went, pale violet at the busiest.
const RAMP = [235, 54, 55, 56, 92, 98, 141, 183, 225];
const shade = (k: number, most: number) => (k <= 0 ? RAMP[0] : RAMP[Math.max(1, Math.ceil(Math.sqrt(k / most) * (RAMP.length - 1)))]);

/** Every seat of GLM-4.7-Flash as one cell, a row of 64 per layer, two layers to a line: dark where the answer never went. */
export function seatBoard(hits: Map<number, number>): string[] {
  const rows: string[] = [], most = Math.max(1, ...hits.values());
  for (let layer = 0; layer < GLM.layers; layer += 2) {
    let line = '  ';
    for (let e = 0; e < GLM.per; e++) {
      const top = shade(hits.get(layer * GLM.per + e) ?? 0, most), low = layer + 1 < GLM.layers ? shade(hits.get((layer + 1) * GLM.per + e) ?? 0, most) : 0;
      line += `\x1b[38;5;${top}m\x1b[48;5;${low}m\u2580`;
    }
    rows.push(`${line}\x1b[0m`);
  }
  return rows;
}
type GlmWord = { text: string; stop?: boolean; calls?: { layer: number; seats: number[] }[] };

/**
 * `quorum ask --glm "why is the sky blue"`: GLM-4.7-Flash answers word by word, and at the end says how fast and how many of its
 * seats the answer called. Every seat is worked out on one Quorum server for now.
 */
export async function askGlm(question: string, out: Pick<NodeJS.WriteStream, 'write' | 'isTTY'> & { columns?: number } = process.stdout, signal?: AbortSignal, ask: typeof fetch = fetch): Promise<void> {
  const late = AbortSignal.timeout(240_000), began = Date.now();
  const res = await ask(`${GLM_URL}/chat`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': CALLER },
    body: JSON.stringify({ messages: [{ role: 'user', content: question }] }), signal: signal ? AbortSignal.any([signal, late]) : late,
  }).catch((e: Error) => { throw signal?.aborted ? e : new Error(`${GLM.model} cannot be reached from here right now. Is this computer online?`); });
  if (res.status === 429) throw new Error(`${GLM.model} is answering as many as it can right now. Ask again in a minute.`);
  if (!res.ok || !res.body) { const said = (await res.text().catch(() => '')).trim(); throw new Error(stopped(res, said) ?? `${GLM.model} is resting right now. ${CLI} ask "…" asks the live chamber meanwhile.`); }
  const lit = new Set<number>(), hits = new Map<number, number>(), dim = (s: string) => (out.isTTY ? grey(s) : s);
  let words = 0, first = 0, rest = '', ended = false, calls = 0, col = 0;
  // On a screen the answer breaks between words, not inside one, at the edge of the terminal.
  const wide = out.isTTY ? Math.max(20, (out.columns ?? 80) - 1) : 0;
  const put = (piece: string) => {
    if (!wide) return void out.write(piece);
    for (const [k, part] of piece.split('\n').entries()) {
      if (k) { out.write('\n'); col = 0; }
      const lead = part.match(/^\s*/)![0], word = part.slice(lead.length);
      if (col && word && col + part.length > wide) { out.write('\n'); col = 0; out.write(word); col = word.length; }
      else { out.write(part); col += part.length; }
    }
  };
  const heard = (name: string, data: string) => {
    const d = JSON.parse(data) as any;
    if (name === 'queue' && d.position > 0) out.write(dim(`  ${d.position} ${d.position === 1 ? 'question is' : 'questions are'} ahead of yours\n`));
    if (name === 'word') {
      const w = d as GlmWord;
      for (const c of w.calls ?? []) for (const s of c.seats) { calls++; if (s >= 0 && s < GLM.seats) { lit.add(s); hits.set(s, (hits.get(s) ?? 0) + 1); } }
      if (w.stop) return;
      if (!first) first = Date.now();
      words++; put(w.text);
    }
    if (name === 'error') throw new Error(d.message ? `${GLM.model} stopped: ${d.message}` : `${GLM.model} stopped partway. Ask again.`);
    if (name === 'done') {
      ended = true;
      const after = d.words > 1 && d.ms > d.firstMs ? (d.words - 1) / ((d.ms - d.firstMs) / 1000) : null, n = (v: number) => v.toLocaleString('en-US');
      const till = first ? ` · ${((first - began) / 1000).toFixed(1)} s to the first` : '';
      const how = `  ${GLM.model} · ${n(words)} words${after ? ` · ${after.toFixed(1)} a second after the first` : ''}${till}`, where = `${n(calls)} seat calls to ${n(lit.size)} of its ${n(GLM.seats)} seats, on one Quorum server`;
      out.write(`\n\n${wide ? `${dim(how)}\n${dim(`  ${where}`)}` : dim(`${how} · ${where}`)}\n`);
      if (wide >= 65 && lit.size && !process.env.NO_COLOR) out.write(`\n${dim(`  all ${n(GLM.seats)} seats, a row of ${GLM.per} for each of its ${GLM.layers} layers, lit where this answer went`)}\n${seatBoard(hits).join('\n')}\n`);
    }
  };
  const text = new TextDecoder();
  for await (const b of res.body as unknown as AsyncIterable<Uint8Array>) {
    rest += text.decode(b, { stream: true });
    for (let cut = rest.indexOf('\n\n'); cut >= 0; cut = rest.indexOf('\n\n')) {
      const block = rest.slice(0, cut); rest = rest.slice(cut + 2);
      let name = 'message', data = '';
      for (const line of block.split('\n')) { if (line.startsWith('event:')) name = line.slice(6).trim(); else if (line.startsWith('data:')) data += line.slice(5).trim(); }
      if (data) heard(name, data);
    }
  }
  if (!ended) throw new Error(`${GLM.model} stopped before the end of its answer. Ask again.`);
}
