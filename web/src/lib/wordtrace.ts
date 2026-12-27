// Following a word of the live model down to Solana. The words come with the experts that were called for them; the
// fingerprints of all 1,024 seats fold in pairs, ten times, into one number (node/src/model/merkle.ts); and the same number
// is in the model's account on chain. The page does the folding and reads the account itself, so nothing here is on our word.
import { b58decode, b58encode } from './b58.ts';
import { brand } from './brand.ts';
import { bytes, DEMO_MODEL, programAddress, rpc, text, view } from './chain.ts';

export const LAYERS = 16, EXPERTS = 64, SEATS = LAYERS * EXPERTS, CALLED = 8, HASH = 32;
/** The tab the calls of the demo's holders are paid from. */
export const TAB = 'DJenS4wLcQGo1guRXPZquTJW1FsNHynFPztx1UozPhc4';

export type Spoken = { text: string; /** the seats called for it, without repeats, in order */ seats: number[]; calls: number };
export type Token = { text: string; e: number[][] };

/** Puts tokens together into words. A word starts where a space does, and takes the calls of every token it is made of. */
export function wordsOf(tokens: Token[]): Spoken[] {
  const out: { text: string; seats: Set<number>; calls: number }[] = [];
  let gap = true;
  for (const t of tokens) {
    const seats = t.e.flatMap((l, layer) => l.map((x) => layer * EXPERTS + x));
    let first = true;
    for (const [part] of t.text.matchAll(/\s+|\S+/g)) {
      if (!/\S/.test(part)) { gap = true; continue; }
      if (gap || !out.length) out.push({ text: '', seats: new Set(), calls: 0 });
      const w = out.at(-1)!;
      w.text += part;
      if (first) { seats.forEach((s) => w.seats.add(s)); w.calls += seats.length; }
      first = gap = false;
    }
  }
  return out.map((w) => ({ ...w, seats: [...w.seats].sort((a, b) => a - b) }));
}

/** A kept answer: every token's experts in a byte each, layer by layer. */
export function unpackTold(kept: { tokens: string[]; e: string }): Token[] {
  const b = bytes(kept.e);
  return kept.tokens.map((t, i) => ({ text: t, e: Array.from({ length: LAYERS }, (_, l) => Array.from(b.subarray((i * LAYERS + l) * CALLED, (i * LAYERS + l + 1) * CALLED))) }));
}

const pair = async (left: Uint8Array, right: Uint8Array) => {
  const two = new Uint8Array(1 + 2 * HASH);
  two[0] = 1; two.set(left, 1); two.set(right, 1 + HASH);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', two));
};
/** From one seat's own fingerprint up to the top, with only its neighbors taken from the rows. What comes out is right only if the seat is. */
export async function climb(leaf: Uint8Array, seat: number, rows: readonly Uint8Array[]): Promise<Uint8Array> {
  let h = leaf, i = seat;
  for (const row of rows.slice(0, -1)) {
    const n = row.length / HASH, at = (k: number) => row.subarray(k * HASH, (k + 1) * HASH);
    h = i % 2 ? await pair(at(i - 1), h) : await pair(h, i + 1 < n ? at(i + 1) : h);
    i >>= 1;
  }
  return h;
}

/** Every row of the fold, from the 1,024 fingerprints to the one number. A row is its hashes, one after another. */
export async function fold(prints: Uint8Array): Promise<Uint8Array[]> {
  if (!prints.length || prints.length % HASH) throw new Error('not a list of fingerprints');
  const rows = [prints];
  while (rows.at(-1)!.length > HASH) {
    const cur = rows.at(-1)!, n = cur.length / HASH, next = new Uint8Array(Math.ceil(n / 2) * HASH);
    await Promise.all(Array.from({ length: Math.ceil(n / 2) }, async (_, i) => {
      const two = new Uint8Array(1 + 2 * HASH), right = Math.min(2 * i + 1, n - 1);
      two[0] = 1;
      two.set(cur.subarray(2 * i * HASH, (2 * i + 1) * HASH), 1);
      two.set(cur.subarray(right * HASH, (right + 1) * HASH), 1 + HASH);
      next.set(new Uint8Array(await crypto.subtle.digest('SHA-256', two)), i * HASH);
    }));
    rows.push(next);
  }
  return rows;
}

export const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export const hashAt = (rows: Uint8Array[], row: number, i: number) => hex(rows[row].subarray(i * HASH, (i + 1) * HASH));

/** GLM-5.2 as it stands in the program: its account, listed on 2026-12-27 and closed until a floor can call its seats. */
export const GLM_ID = 1, GLM_SEATS = 19200;
export type Listed = { slot: number; model: string; name: string; root: string; seats: number; open: boolean };

const modelOf = async (id: number) => b58encode(await programAddress([text('model'), Uint8Array.of(id & 0xff, id >> 8)], b58decode(brand.programId)));
/** A model's account: discriminator, number, name, root, then its shape. `active` comes after the size of an expert. */
export function readModel(m: Uint8Array): Omit<Listed, 'slot' | 'model'> {
  const d = view(m);
  return { name: new TextDecoder().decode(m.subarray(10, 42)).replace(/\0+$/, ''), root: hex(m.subarray(42, 74)), seats: (d.getUint16(74, true) - d.getUint16(76, true)) * d.getUint16(78, true), open: m[89] === 1 };
}

/** One model as Solana has it right now. */
export async function listed(id: number, signal?: AbortSignal): Promise<Listed> {
  const model = await modelOf(id), { context, value } = await rpc<{ context: { slot: number }; value: { owner: string; data: [string, string] } | null }>('getAccountInfo', [model, { encoding: 'base64', commitment: 'confirmed' }], signal);
  if (value?.owner !== brand.programId) throw new Error('the public RPC did not answer');
  return { slot: context.slot, model, ...readModel(bytes(value.data[0])) };
}

let glm: Promise<{ rows: Uint8Array[]; on: Listed }> | null = null;
/** Does this fingerprint go up to GLM-5.2's number on Solana, from that seat? The neighbors it needs on the way come from the list of all 19,200, which is read once. */
export async function onSolana(seat: number, print: string): Promise<{ same: boolean; root: string; slot: number }> {
  glm ??= Promise.all([fetch('/glm-5.2.prints').then(async (r) => { if (!r.ok) throw new Error('the fingerprints did not load'); return fold(new Uint8Array(await r.arrayBuffer())); }), listed(GLM_ID)]).then(([rows, on]) => ({ rows, on }));
  glm.catch(() => { glm = null; });
  const { rows, on } = await glm, leaf = Uint8Array.from({ length: HASH }, (_, i) => parseInt(print.slice(i * 2, i * 2 + 2), 16));
  return { same: hex(await climb(leaf, seat, rows)) === on.root, root: on.root, slot: on.slot };
}

export type Books = { slot: number; model: string; name: string; root: string; seats: number; setAside: bigint };

/** The model's account and the tab, as Solana has them right now. */
export async function books(signal?: AbortSignal): Promise<Books> {
  const model = await modelOf(DEMO_MODEL);
  const { context, value } = await rpc<{ context: { slot: number }; value: ({ owner: string; data: [string, string] } | null)[] }>('getMultipleAccounts', [[model, TAB], { encoding: 'base64', commitment: 'confirmed' }], signal);
  if (value.length !== 2 || value.some((a) => a?.owner !== brand.programId)) throw new Error('the public RPC did not answer');
  const [m, t] = value.map((a) => bytes(a!.data[0])), pay = view(t), { name, root, seats } = readModel(m);
  return { slot: context.slot, model, name, root, seats, setAside: pay.getBigUint64(112, true) - pay.getBigUint64(120, true) };
}
