// Talks to the floor of the real chamber: status, a streamed chat, and checking each voucher's signature here.
import { b58decode } from './b58.ts';

export const FLOOR = (process.env.NEXT_PUBLIC_FLOOR_URL ?? 'https://quorum-floor.onrender.com').replace(/\/$/, '');

/** Where an app finds the same floor, in OpenAI's format: this site's own name, passed on by its host. */
export const API = FLOOR === 'https://quorum-floor.onrender.com' ? 'https://quorumchamber.com/v1' : `${FLOOR}/v1`;

export type MachineView = {
  index: number;
  label: string;
  node: string;
  seats: number;
  calls: string;
  owedMicro: string;
  paidMicro: string;
  avgMs: number | null;
  bad: string | null;
  thisChat?: string;
};

export type ProofView = {
  seed: string;
  prompt: string;
  maxNew: number;
  temperature: number;
  topP: number;
  text: string;
  fingerprint: string;
  ms: number;
  reference: string | null;
};

/** Holders of the demo's model on Solana, who compute a share of the calls again and are paid for it from our tab. Sums are micro USDC. */
export type Second = { model: number; tab: string; share: number; pricePerMCalls: string; dailyMicro: string; todayMicro: string; asked: number; same: number; caught: number; holders: number; seats: number; paidMicro: string };

/** The book the demo reads between questions, so that a holder who is there has something to check. `at` is how far it is, 0 to 1. */
export type Reading = { title: string; at: number; on: boolean; line: string };

/** People who sat down without a wallet, and how what they worked out compared with the demo's own answers. */
export type Guests = { title: string; now: number; sat: number; answered: number; same: number; /** How many words of the book got a color, by visitors only. */ book?: { words: number; done: number } };

export type Status = {
  model: { name: string; repo: string; revision: string; license: string; layers: number; experts: number; topK: number; seats: number };
  phase: 'loading' | 'waiting' | 'proving' | 'ready' | 'error';
  step: string;
  error: string | null;
  upSecs: number;
  machines: MachineView[];
  audit: { seats: number[]; checked: number; identical: number };
  proof: ProofView[];
  reference: { machine: string | null; weightsRoot: string | null } | null;
  queue: number;
  served: { chats: number; tokens: number; ms: number };
  tab: string | null;
  /** When this floor began counting. A new version goes on from the totals of the one before. */
  since?: string;
  /** How often each seat was called since then. */
  seatCalls?: { calls: number[]; total: number };
  second?: Second | null;
  reading?: Reading | null;
  guests?: Guests | null;
  /** This floor answers with seats sent home when a question asks for it. */
  rooms?: boolean;
  /** How many seats a question may have its asker's own tab work on. */
  own?: number;
  /** This floor reads a long text before its question is asked. */
  early?: boolean;
  /** And begins a short answer before Ask (lib/soon.ts). */
  soon?: boolean;
};

export type StartEv = { /** The asker's own seats, when they put this answer before the others in line. */ seats?: number; promptTokens: number; reused?: number; /** Tokens of this question that were read before it was asked. */ early?: number; seed: string; temperature: number; topP: number; maxNew: number; proof: string | null; tab: string; machines: { index: number; label: string; node: string; seats: number }[] };
/** `pass`: which word of its trip to the seats this is, of how many. The first one carries the time. */
export type TokenEv = { /** What the asker's own seats were asked for this word: the seat, its vector, and the fingerprint of the right answer. */ own?: [number, string, string][]; i: number; id: number; text: string; ms: number; /** The form alone says it, so the model wasn't asked. */ given?: true; pass?: [number, number]; e: number[][]; m: number[][]; c: number[]; a: [number, number] };
export type VoucherEv = { m: number; node: string; tab: string; cumulative: string; usage: string; sig: string };
export type DoneEv = {
  tokens: number;
  /** It ended by itself. False when it was as long as it may be. */
  stopped?: boolean;
  fingerprint: string;
  ms: number;
  firstMs: number;
  tokPerSec: number;
  /** Trips to the seats after the prompt, and how many words were tried early and kept. */
  passes?: number;
  /** Tokens of a form that the model wasn't asked for. */
  given?: number;
  right?: number;
  promptTokens?: number;
  reused?: number;
  checked: number;
  identical: number;
  machines: MachineView[];
  proof: { seed: string; fingerprint: string; boot: string | null; reference: string | null; matchesBoot: boolean; matchesReference: boolean | null } | null;
};

export type Handlers = {
  queue?: (d: { position: number }) => void;
  start?: (d: StartEv) => void;
  prefill?: (d: { tokens: number; ms: number; heat: number[] }) => void;
  token?: (d: TokenEv) => void;
  voucher?: (d: VoucherEv) => void;
  done?: (d: DoneEv) => void;
  error?: (d: { message: string }) => void;
  /** An answer nobody asked for yet isn't begun now. */
  busy?: () => void;
};

export async function getStatus(signal?: AbortSignal): Promise<Status> {
  const res = await fetch(`${FLOOR}/v1/status`, { signal, cache: 'no-store' });
  if (!res.ok) throw new Error(`floor ${res.status}`);
  return res.json();
}

/** Who holds the demo's model. `map`: one bit for each seat, base64. Sums are micro USDC: signed for by the floor, and cashed in on Solana. */
export type Holders = {
  model: number; tab: string; seats: number; perLayer: number; paidMicro: string; ageMs: number;
  holders: { wallet: string; node: string; map: string; count: number; calls: string; signedMicro: string; cashedMicro: string; state: 'here' | 'away' | 'short'; quietMs?: number | null }[];
};

/** `wallet`: one that may have claimed a moment ago, so the floor looks for it sooner. */
export async function getHolders(wallet: string, signal?: AbortSignal, floor = FLOOR): Promise<Holders | null> {
  const res = await fetch(`${floor}/v1/holders${wallet ? `?wallet=${wallet}` : ''}`, { signal, cache: 'no-store' });
  if (!res.ok) throw new Error(`floor ${res.status}`);
  return res.json();
}

/** A wallet without the $QRM for its seats is asked nothing, so its seats are free for the next one. */
export const sitting = (h: Pick<Holders['holders'][number], 'state'>): boolean => h.state !== 'short';

/** The seats that have a holder, leaving out `wallet`'s own. */
export const takenBy = (h: Holders, wallet = ''): Set<number> => new Set(h.holders.filter((x) => sitting(x) && x.wallet !== wallet).flatMap(({ map }) => {
  const bits = Uint8Array.from(atob(map), (c) => c.charCodeAt(0));
  return Array.from({ length: h.seats }, (_, i) => i).filter((i) => bits[i >> 3] & (1 << (i & 7)));
}));

export type ChatBody = { messages?: { role: 'system' | 'user' | 'assistant'; content: string }[]; proof?: string; maxTokens?: number; temperature?: number; seed?: string; /** Seats to leave empty: base64, one bit a seat. */ empty?: string; /** Seats this tab holds, whose calls it wants to work out too. */ own?: number[]; /** The name its question was read under before it was asked (readEarly.ts). */ early?: string; /** Under this name it is begun before it's asked (soon.ts). */ soon?: string; /** Read from the first letter, also when the floor still has it in memory (lib/race.ts). */ fresh?: boolean; /** A JSON schema: the answer comes as JSON of that shape (lib/table.ts). */ form?: object };

/** POST a chat and dispatch the server-sent events as they arrive. Resolves when the stream ends. */
export const chat = (body: ChatBody, on: Handlers, signal?: AbortSignal, seatKey?: string) => told('chat', body, on, signal, seatKey);

/** Sends JSON to the floor. It isn't called JSON: a browser asks for leave first, a whole trip there and back, before it sends anything it can't call plain text. */
export const post = (path: string, body: unknown, o: { signal?: AbortSignal; key?: string } = {}) =>
  fetch(`${FLOOR}${path}`, { method: 'POST', body: JSON.stringify(body), signal: o.signal, ...(o.key && { headers: { authorization: `Bearer ${o.key}` } }) });

/** Sends something to the floor and hands over what it says, event by event. */
export async function told(path: 'chat' | 'early' | 'foresee' | 'sit' | 'sort' | 'typos' | 'watch', body: unknown, on: object, signal?: AbortSignal, seatKey?: string): Promise<void> {
  const res = await post(`${path === 'watch' ? '/pay' : ''}/v1/${path}`, body, { signal, key: seatKey });
  if (!res.ok || !res.body) {
    // What stands in front of our server takes some texts for an attack, a piece of SQL above all, and answers with a page of its own.
    let msg = res.status === 403 ? 'the network in front of our server took that text for an attack and stopped it. It does that with some pieces of SQL. Ask in other words' : `the floor answered ${res.status}`;
    try {
      const { error } = (await res.json()) as { error?: string | { message: string } };
      msg = (typeof error === 'string' ? error : error?.message) ?? msg;
    } catch {}
    throw new Error(msg);
  }
  return hear(res.body, on);
}

/** Hands over what a stream of server-sent events says, event by event, until it ends. */
export async function hear(body: ReadableStream<Uint8Array>, on: object): Promise<void> {
  const reader = body.pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>).getReader();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let cut: number;
    while ((cut = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, cut);
      buf = buf.slice(cut + 2);
      let ev = 'message';
      let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event: ')) ev = line.slice(7);
        else if (line.startsWith('data: ')) data += line.slice(6);
      }
      if (!data) continue;
      const fn = (on as Record<string, ((d: unknown) => void) | undefined>)[ev];
      fn?.(JSON.parse(data));
    }
  }
}

const PREFIX = new TextEncoder().encode('quorum/voucher/1');
const hex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));

/** The exact bytes the session key signed: prefix, tab, seat machine, cumulative micro-USDC, usage hash. */
export function voucherMessage(v: VoucherEv): Uint8Array<ArrayBuffer> {
  const amount = new Uint8Array(8);
  new DataView(amount.buffer).setBigUint64(0, BigInt(v.cumulative), true);
  const parts = [PREFIX, b58decode(v.tab), b58decode(v.node), amount, hex(v.usage)];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const keys = new Map<string, Promise<CryptoKey>>();

/** Check a voucher's Ed25519 signature in this browser. null when the browser has no Ed25519. */
export async function verifyVoucher(v: VoucherEv): Promise<boolean | null> {
  try {
    let k = keys.get(v.tab);
    if (!k) {
      k = crypto.subtle.importKey('raw', b58decode(v.tab), { name: 'Ed25519' }, false, ['verify']);
      keys.set(v.tab, k);
    }
    return await crypto.subtle.verify({ name: 'Ed25519' }, await k, hex(v.sig), voucherMessage(v));
  } catch {
    return null;
  }
}

export const usd = (micro: string | number | bigint, digits = 6) => `$${(Number(micro) / 1e6).toFixed(digits)}`;
export const short = (s: string, n = 6) => (s.length > n * 2 + 1 ? `${s.slice(0, n)}…${s.slice(-n)}` : s);
