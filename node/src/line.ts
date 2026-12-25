// One open line between a floor and a seat machine. A word on a big model is hundreds of small calls, and as separate
// HTTP requests most of their time goes to headers. Here each call and each answer is one frame on a connection that
// stays open:
//
//   call:   u32 id | u16 voucher bytes | voucher | the call
//   answer: u32 id | u16 status | the answer, or a JSON error
//
// The tab is named once, when the line opens. A seat that knows nothing of lines answers 404 to the upgrade, or hangs up
// on it, and its calls go out as plain requests.
import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';

export type Reply = { status: number; body: Buffer };
/** An answer with the protocol's headers beside it, as plain requests and relays carry it. */
export type Headed = Reply & { headers: Record<string, string> };
type Waiting = { ok: (r: Reply) => void; no: (e: Error) => void; at: number };
/** One connection and the calls waiting on it. */
type Open = { ws: WebSocket; waiting: Map<number, Waiting>; closed: boolean };
/** The connection went away under a call. The same call can be sent again on a new one: an answer depends on nothing before it. */
class Broke extends Error {}

const MAX = 32 << 20, PLAIN_FOR_MS = 60_000, PING_MS = 25_000, FORGOTTEN_MS = 5 * 60_000;

export class Line {
  private now: Promise<Open | null> | null = null;
  private open: Open | null = null;
  private plainUntil = 0;
  private next = 0;
  private readonly trips: number[] = [];

  /**
   * `plain` sends the same call without a line. An idle line is pinged, because networks forget a connection that is quiet
   * for long and say nothing about it.
   */
  constructor(private readonly url: string, private readonly tab: string, private readonly idleMs: number, private readonly plain: (voucher: string | undefined, body: Uint8Array) => Promise<Reply>, private readonly pingMs = PING_MS) {}

  /** Milliseconds there and back with nothing to do at the far end, the middle of the last few. */
  get trip(): number | null {
    return this.trips.length ? [...this.trips].sort((a, b) => a - b)[this.trips.length >> 1] : null;
  }

  async send(voucher: string | undefined, body: Uint8Array): Promise<Reply> {
    try {
      return await this.once(voucher, body);
    } catch (e) {
      if (!(e instanceof Broke)) throw e;
      return this.once(voucher, body).catch(() => { throw e; });
    }
  }

  private async once(voucher: string | undefined, body: Uint8Array): Promise<Reply> {
    if (Date.now() < this.plainUntil) return this.plain(voucher, body);
    const dialled = (this.now ??= this.dial()), on = await dialled;
    if (!on) return this.plain(voucher, body);
    if (on.ws.readyState !== WebSocket.OPEN) {
      if (this.now === dialled) this.now = null;
      throw new Broke(`${this.url} hung up`);
    }
    const id = (this.next = (this.next + 1) >>> 0), v = voucher ? Buffer.byteLength(voucher) : 0, f = Buffer.allocUnsafe(6 + v + body.length);
    f.writeUInt32LE(id, 0);
    f.writeUInt16LE(v, 4);
    if (voucher) f.write(voucher, 6, 'utf8');
    f.set(body, 6 + v);
    return new Promise<Reply>((ok, no) => {
      on.waiting.set(id, { ok, no, at: Date.now() });
      this.hold(on);
      on.ws.send(f);
    });
  }

  /** An idle line keeps neither side's process running; one with a call on it does. */
  private hold({ ws, waiting }: Open) {
    const s = (ws as unknown as { _socket?: { ref(): void; unref(): void } })._socket;
    if (waiting.size) s?.ref();
    else s?.unref();
  }

  private dial(): Promise<Open | null> {
    const mine: Promise<Open | null> = new Promise((resolve, reject) => {
      const ws = new WebSocket(`${this.url.replace(/^http/, 'ws')}/v1/line?tab=${this.tab}`, { perMessageDeflate: false, maxPayload: MAX, handshakeTimeout: 10_000 });
      const on: Open = { ws, waiting: new Map(), closed: false }, timers: NodeJS.Timeout[] = [];
      let why = 'hung up', quiet = false, heard = true, opened = false, pinged = 0;
      const every = (ms: number, f: () => void) => timers.push(setInterval(f, ms).unref());
      const forget = () => { if (this.now === mine) this.now = null; };
      const goPlain = () => {
        this.plainUntil = Date.now() + PLAIN_FOR_MS;
        forget();
        resolve(null);
      };
      ws.on('open', () => {
        opened = true;
        this.open = on;
        every(1000, () => {
          const [first] = on.waiting.values();
          if (!first || Date.now() - first.at <= this.idleMs) return;
          why = `sent nothing for ${this.idleMs / 1000} s`;
          quiet = true;
          ws.terminate();
        });
        every(this.pingMs, () => {
          if (!heard) return ws.terminate();
          heard = false;
          pinged = performance.now();
          ws.ping();
        });
        this.hold(on);
        resolve(on);
      });
      ws.on('pong', () => {
        heard = true;
        this.trips.push(performance.now() - pinged);
        if (this.trips.length > 9) this.trips.shift();
      });
      ws.on('unexpected-response', (_q, res) => {
        res.resume();
        ws.terminate();
        goPlain();
      });
      ws.on('message', (d: Buffer) => {
        heard = true;
        const w = d.length >= 6 ? on.waiting.get(d.readUInt32LE(0)) : undefined;
        if (!w) return;
        on.waiting.delete(d.readUInt32LE(0));
        this.hold(on);
        w.ok({ status: d.readUInt16LE(4), body: d.subarray(6) });
      });
      ws.on('error', (e: Error & { code?: string }) => {
        why = e.message;
        if (e.code === 'ECONNRESET' && !opened) goPlain();
      });
      ws.on('close', () => {
        timers.forEach(clearInterval);
        const e = new (quiet || on.closed ? Error : Broke)(`${this.url} ${why}`), all = [...on.waiting.values()];
        on.waiting.clear();
        forget();
        if (this.open === on) this.open = null;
        all.forEach((w) => w.no(e));
        reject(new Error(e.message));
      });
    });
    return mine;
  }

  close() {
    if (!this.open) return;
    this.open.closed = true;
    this.open.ws.terminate();
  }
}

/** Answers what comes in on one line. */
export function serveLine(ws: WebSocket, answer: (voucher: string | undefined, body: Buffer) => Reply | Promise<Reply>) {
  // A floor pings its lines. One that has said nothing for minutes is gone, whether or not the network said so.
  let heard = Date.now();
  const watch = setInterval(() => { if (Date.now() - heard > FORGOTTEN_MS) ws.terminate(); }, 60_000).unref();
  ws.on('close', () => clearInterval(watch));
  ws.on('ping', () => (heard = Date.now()));
  ws.on('error', () => ws.terminate());
  ws.on('message', async (d: Buffer) => {
    heard = Date.now();
    const v = d.length >= 6 ? d.readUInt16LE(4) : 0;
    if (d.length < 6 + v) return ws.terminate();
    let r: Reply;
    try {
      r = await answer(v ? d.toString('utf8', 6, 6 + v) : undefined, d.subarray(6 + v));
    } catch (e) {
      r = { status: 500, body: Buffer.from(JSON.stringify({ error: (e as Error).message })) };
    }
    const f = Buffer.allocUnsafe(6 + r.body.length);
    d.copy(f, 0, 0, 4);
    f.writeUInt16LE(r.status, 4);
    r.body.copy(f, 6);
    if (ws.readyState === WebSocket.OPEN) ws.send(f);
  });
}

/** Lets floors open lines to a seat's own server. `answer` gets what a plain request would carry. */
export function acceptLines(server: Server, answer: (tab: string, voucher: string | undefined, body: Buffer) => Reply | Promise<Reply>) {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: MAX });
  server.on('upgrade', (req, socket, head) => {
    const u = new URL(req.url ?? '/', 'http://seat');
    if (u.pathname !== '/v1/line') return void socket.end('HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n');
    const tab = u.searchParams.get('tab') ?? '';
    wss.handleUpgrade(req, socket, head, (ws) => serveLine(ws, (voucher, body) => answer(tab, voucher, body)));
  });
  return { close: () => wss.clients.forEach((c) => c.terminate()) };
}
