// A seat in a browser tab. It answers floors the way node/src/seat/server.ts does, through the same relay, with the same
// rule: a tab may owe a little, and past that it pays before it is answered. node/test/web-tab-seat.test.ts asks both the
// same things and holds them together.
import { b58decode, b58encode } from './b58';
import { bytes as unbase64, text, view } from './chain';
import { TOY, expertWeights, ffn, type ExpertWeights } from './toy';
import { joinBytes } from './tx';

export type Tab = { payer: Uint8Array; sessionKey: Uint8Array; mint: Uint8Array; deposit: bigint; paid: bigint; closingAt: bigint };
export type Voucher = { cumulative: bigint; usageHash: Uint8Array; signature: Uint8Array };
export type Ledger = { sessionKey: string; calls: bigint; best: Voucher | null; rateBp: number };
export type Reads = {
  tab(address: string): Promise<Tab | null>;
  /** The holder rate the tab's payer earns, in basis points. */
  rateBp(payer: Uint8Array): Promise<number>;
  /** What this tab has already paid this node on chain, under this session key. */
  redeemed(address: string, sessionKey: Uint8Array): Promise<bigint>;
};
export type Head = Record<string, string>;
export type Answer = { status: number; headers: Head; body: Uint8Array };

const MAX_BODY = 256 * 1024, HIDDEN = TOY.hidden;
export const CREDIT = 20_000n;

const base64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const hex = (b: Uint8Array) => Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
const unhex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (v) => parseInt(v, 16));

export const encodeVoucher = (v: Voucher) => `${v.cumulative}.${hex(v.usageHash)}.${b58encode(v.signature)}`;
export function decodeVoucher(s: string): Voucher {
  const [amount, hash, sig] = s.split('.');
  if (!amount || !/^\d{1,20}$/.test(amount) || !hash || !/^[0-9a-f]{64}$/.test(hash) || !sig) throw new Error('malformed voucher');
  let signature: Uint8Array;
  try { signature = b58decode(sig); } catch { throw new Error('malformed voucher signature'); }
  if (signature.length !== 64) throw new Error('malformed voucher signature');
  return { cumulative: BigInt(amount), usageHash: unhex(hash), signature };
}

/** The 120 bytes a tab's session key signs, and the program checks. */
export function voucherMessage(tab: Uint8Array, node: Uint8Array, cumulative: bigint, usageHash: Uint8Array): Uint8Array {
  const amount = new Uint8Array(8);
  view(amount).setBigUint64(0, cumulative, true);
  return joinBytes(text('quorum/voucher/1'), tab, node, amount, usageHash);
}

async function signedBy(key: Uint8Array, message: Uint8Array, signature: Uint8Array): Promise<boolean> {
  try {
    const k = await crypto.subtle.importKey('raw', key as BufferSource, 'Ed25519', false, ['verify']);
    return await crypto.subtle.verify('Ed25519', k, signature as BufferSource, message as BufferSource);
  } catch {
    return false;
  }
}

export const owedMicro = (calls: bigint, pricePerMCalls: bigint, rateBp: number) => (calls * pricePerMCalls * (10_000n - BigInt(rateBp))) / 10_000_000_000n;

/** What a tab computes with, as in node/src/seat/server.ts. */
export type TabRuntime = {
  name: string;
  seats: number[];
  has(seat: number): boolean;
  answer(seats: number[], x: Uint8Array): Uint8Array<ArrayBuffer> | null;
  expects: string;
  /** Bytes of one vector. A runtime that says so can be asked about several in one request. */
  vector?: number;
};

/** The toy chamber: its weights are made from a seed, so there is nothing to read. */
export function toySeats(seats: number[]): TabRuntime {
  const held = new Map<number, ExpertWeights>(seats.map((s) => [s, expertWeights(TOY, s)]));
  return {
    name: TOY.name, seats: [...held.keys()], has: (s) => held.has(s), expects: `${HIDDEN} float64 values`,
    answer(asked, x) {
      if (x.length !== HIDDEN * 8) return null;
      const vector = new Float64Array(x.slice().buffer), out = new Float64Array(asked.length * HIDDEN);
      asked.forEach((s, i) => out.set(ffn(held.get(s)!, vector, HIDDEN, TOY.inter), i * HIDDEN));
      return new Uint8Array(out.buffer);
    },
  };
}

type Saved = Record<string, { sessionKey: string; calls: string; best: string | null; rateBp: number }>;

export type TabSeatOptions = { node: string; runtime: TabRuntime; pricePerMCalls: bigint; reads: Reads; notes?: string; save?: (notes: string) => Promise<unknown>; creditMicro?: bigint };

export class TabSeat {
  readonly ledgers = new Map<string, Ledger>();
  private readonly node: Uint8Array;
  private readonly credit: bigint;
  /** Calls answered since this tab opened. */
  served = 0;

  constructor(readonly o: TabSeatOptions) {
    this.node = b58decode(o.node);
    this.credit = o.creditMicro ?? CREDIT;
    const saved = JSON.parse(o.notes ?? '{}') as Saved;
    for (const [tab, l] of Object.entries(saved)) this.ledgers.set(tab, { ...l, calls: BigInt(l.calls), best: l.best ? decodeVoucher(l.best) : null });
  }

  private async keep() {
    const out: Saved = {};
    for (const [tab, l] of this.ledgers) out[tab] = { sessionKey: l.sessionKey, calls: l.calls.toString(), best: l.best ? encodeVoucher(l.best) : null, rateBp: l.rateBp };
    await this.o.save?.(JSON.stringify(out));
  }

  /** Drops a tab that is over and settled. */
  async forget(tabKey: string) {
    if (this.ledgers.delete(tabKey)) await this.keep();
  }

  owed = (l: Pick<Ledger, 'calls' | 'rateBp'>) => owedMicro(l.calls, this.o.pricePerMCalls, l.rateBp);

  private async ledger(tabKey: string): Promise<{ tab: Tab; l: Ledger } | { status: number; error: string }> {
    let key: Uint8Array;
    try { key = b58decode(tabKey); } catch { key = new Uint8Array(0); }
    if (key.length !== 32) return { status: 402, error: 'bad tab address' };
    const tab = await this.o.reads.tab(tabKey).catch(() => undefined);
    if (tab === undefined) return { status: 503, error: 'the seat could not read that tab from chain right now; try again shortly' };
    if (!tab) return { status: 402, error: 'no open tab at that address' };
    if (tab.closingAt !== 0n) return { status: 402, error: 'that tab is closing' };
    const sessionKey = b58encode(tab.sessionKey), known = () => { const l = this.ledgers.get(tabKey); return l?.sessionKey === sessionKey ? l : null; };
    let l = known();
    if (!l) {
      const rateBp = await this.o.reads.rateBp(tab.payer).catch(() => null);
      if (rateBp === null) return { status: 503, error: 'the seat could not read the payer from chain right now; try again shortly' };
      // Several first calls can be waiting on the chain together, and all of them count in one ledger.
      l = known() ?? { sessionKey, calls: 0n, best: null, rateBp };
      this.ledgers.set(tabKey, l);
    }
    return { tab, l };
  }

  /** Takes a voucher if it is signed by the tab's session key, names this seat, and raises the total. */
  private async accept(tabKey: string, tab: Tab, l: Ledger, header: string | undefined): Promise<string | null> {
    if (!header) return null;
    let v: Voucher;
    try { v = decodeVoucher(header); } catch (e) { return (e as Error).message; }
    if (!(await signedBy(tab.sessionKey, voucherMessage(b58decode(tabKey), this.node, v.cumulative, v.usageHash), v.signature))) return 'voucher signature does not match this tab and seat';
    if (!l.best || v.cumulative > l.best.cumulative) {
      l.best = v;
      await this.keep();
    }
    return null;
  }

  /** One request, as the relay hands it over. */
  async hear(method: string, path: string, headers: Head, body: Uint8Array): Promise<Answer> {
    try {
      return await this.route(method, new URL(path, 'http://seat').pathname, headers, body);
    } catch {
      return said(500, { error: 'the seat failed on this call' });
    }
  }

  private async route(method: string, path: string, headers: Head, body: Uint8Array): Promise<Answer> {
    if (method === 'GET' && path === '/v1/seat') return said(200, { node: this.o.node, model: this.o.runtime.name, seats: this.o.runtime.seats, pricePerMCalls: this.o.pricePerMCalls.toString(), creditMicro: this.credit.toString(), rpc: null });
    if (method !== 'POST' || (path !== '/v1/call' && path !== '/v1/pay')) return said(404, { error: 'not found' });
    const tabKey = headers['x-quorum-tab'] ?? '', found = await this.ledger(tabKey);
    if ('error' in found) return said(found.status, { error: found.error });
    const { tab, l } = found, bad = await this.accept(tabKey, tab, l, headers['x-quorum-voucher']);
    if (bad) return said(400, { error: bad });
    const paid = () => l.best?.cumulative ?? 0n, tally = () => ({ calls: l.calls.toString(), owed: this.owed(l).toString(), paid: paid().toString() });
    if (path === '/v1/pay') return said(200, { ...tally(), voucher: l.best ? encodeVoucher(l.best) : null });

    const raw = headers['content-type'] === 'application/octet-stream';
    const { runtime } = this.o;
    let groups: number[][], x = body;
    if (body.length > MAX_BODY) return said(400, { error: 'the vector did not arrive whole' });
    if (raw) {
      groups = (headers['x-quorum-seats'] ?? '').split(';').map((g) => g.split(',').filter(Boolean).map(Number));
    } else {
      try {
        const j = JSON.parse(new TextDecoder().decode(body)) as { seats?: unknown; x?: unknown };
        groups = [Array.isArray(j.seats) ? (j.seats as number[]) : []];
        x = unbase64(String(j.x ?? ''));
      } catch {
        return said(400, { error: 'body must be JSON: {seats, x}' });
      }
    }
    const seats = groups.flat(), missing = seats.filter((s) => !runtime.has(s));
    if (groups.some((g) => !g.length) || missing.length) return said(409, { error: 'not seated here', missing });
    if (groups.length > 1 && runtime.vector === undefined) return said(400, { error: 'one vector a request, please' });
    const one = groups.length > 1 ? runtime.vector! : x.length;
    if (x.length !== one * groups.length) return said(400, { error: `${groups.length} vectors must be ${one * groups.length} bytes, not ${x.length}` });

    const n = BigInt(seats.length), after = () => this.owed({ ...l, calls: l.calls + n });
    if (after() - paid() > this.credit) return said(402, { error: 'pay', ...tally() });
    // Vouchers past the deposit are never paid. The slip is only read once the total outgrows what is left in the tab.
    const left = tab.deposit - tab.paid;
    if (after() > left) {
      const redeemed = await this.o.reads.redeemed(tabKey, tab.sessionKey).catch(() => null);
      if (redeemed === null) return said(503, { error: 'the seat could not read what that tab has paid right now; try again shortly' });
      if (after() - redeemed > left) return said(402, { error: "the tab's deposit is used up: open another tab", ...tally() });
    }
    const parts: Uint8Array[] = [];
    for (const [i, g] of groups.entries()) {
      const part = runtime.answer(g, x.subarray(i * one, (i + 1) * one));
      if (!part) return said(400, { error: `x must be ${runtime.expects}` });
      parts.push(part);
    }
    l.calls += n;
    this.served += seats.length;
    const now = tally(), answer = parts.length === 1 ? parts[0] : joinBytes(...parts);
    if (!raw) return said(200, { out: base64(answer), ...now });
    return { status: 200, headers: { 'content-type': 'application/octet-stream', 'x-quorum-calls': now.calls, 'x-quorum-owed': now.owed, 'x-quorum-paid': now.paid }, body: answer };
  }
}

const said = (status: number, body: unknown): Answer => ({ status, headers: { 'content-type': 'application/json' }, body: text(JSON.stringify(body)) });

type Frame = { t: string; id: number; nonce: string; raw?: boolean; method: string; path: string; headers: Head; body?: string };

function pack(f: object, body: Uint8Array, raw: boolean): string | Uint8Array {
  if (!raw) return JSON.stringify({ ...f, body: base64(body) });
  const head = text(JSON.stringify(f)), size = new Uint8Array(4);
  view(size).setUint32(0, head.length, true);
  return joinBytes(size, head, body);
}

function unpack(data: string | ArrayBuffer): { f: Frame; body: Uint8Array } {
  if (typeof data === 'string') { const f = JSON.parse(data) as Frame; return { f, body: unbase64(f.body ?? '') }; }
  const b = new Uint8Array(data), end = 4 + view(b).getUint32(0, true);
  if (end > b.length) throw new Error('the head runs past the end');
  return { f: JSON.parse(new TextDecoder().decode(b.subarray(4, end))) as Frame, body: b.slice(end) };
}

/** `open` once a call sent to this seat's public address has come back to it, which is the only proof floors can reach it. */
export type Reach = 'connecting' | 'open';
export type LinkOptions = {
  relay: string;
  address: string;
  sign: (message: Uint8Array) => Promise<Uint8Array>;
  hear: (method: string, path: string, headers: Head, body: Uint8Array) => Promise<Answer>;
  onReach?: (r: Reach) => void;
  /** How often the tab calls itself, how long that call may take, and the first wait before connecting again. */
  checkMs?: number;
  answerMs?: number;
  waitMs?: number;
};

/** Keeps this tab on the relay. A browser isn't told when its connection has quietly died, so the tab calls itself through the relay to find out. */
export function link(o: LinkOptions) {
  const base = o.relay.replace(/\/$/, ''), first = o.waitMs ?? 1000;
  let ws: WebSocket | null = null, wait = first, stopped = false, retry: ReturnType<typeof setTimeout> | undefined, looking = '', seen: (() => void) | null = null;

  const connect = () => {
    clearTimeout(retry);
    if (stopped) return;
    const sock = new WebSocket(`${base.replace(/^http/, 'ws')}/v1/attach`);
    ws = sock;
    sock.binaryType = 'arraybuffer';
    let raw = false;
    const slow = setTimeout(() => drop(sock), 15_000);
    sock.onmessage = async (e: MessageEvent<string | ArrayBuffer>) => {
      let f: Frame, body: Uint8Array;
      try { ({ f, body } = unpack(e.data)); } catch { return; }
      if (f.t === 'challenge') {
        raw = f.raw === true;
        sock.send(JSON.stringify({ t: 'hello', key: o.address, sig: base64(await o.sign(text(`quorum relay attach ${f.nonce}`))), raw }));
      } else if (f.t === 'ready') {
        clearTimeout(slow);
        wait = first;
        void check();
      } else if (f.t === 'req') {
        if (looking && f.path.endsWith(`?ping=${looking}`)) seen?.();
        const a = await o.hear(f.method, f.path, f.headers ?? {}, body);
        if (sock.readyState === WebSocket.OPEN) sock.send(pack({ t: 'res', id: f.id, status: a.status, headers: a.headers }, a.body, raw) as string);
      }
    };
    sock.onclose = () => { clearTimeout(slow); drop(sock); };
  };

  /** Lets go of a socket and opens another a little later. An older socket that closes after it was replaced changes nothing. */
  const drop = (sock: WebSocket | null) => {
    if (stopped || sock !== ws) return;
    ws = null;
    sock?.close();
    o.onReach?.('connecting');
    retry = setTimeout(connect, wait);
    wait = Math.min(wait * 2, 30_000);
  };

  const check = async () => {
    const sock = ws;
    if (stopped || !sock || sock.readyState !== WebSocket.OPEN || looking) return;
    const nonce = (looking = hex(crypto.getRandomValues(new Uint8Array(8))));
    const back = new Promise<boolean>((done) => { seen = () => done(true); setTimeout(() => done(false), o.answerMs ?? 10_000); });
    fetch(`${base}/k/${o.address}/v1/seat?ping=${nonce}`, { mode: 'no-cors', cache: 'no-store' }).catch(() => {});
    const ok = await back;
    looking = '';
    seen = null;
    if (stopped || sock !== ws) return;
    if (ok) o.onReach?.('open');
    else drop(sock);
  };

  const every = setInterval(() => void check(), o.checkMs ?? 60_000);
  o.onReach?.('connecting');
  connect();
  return {
    /** Looks now, for when the computer has just woken up or changed networks. */
    look: () => (ws ? void check() : connect()),
    stop() { stopped = true; clearInterval(every); clearTimeout(retry); ws?.close(); },
  };
}
