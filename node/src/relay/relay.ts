// A relay lets a seat answer from behind a home router. The seat opens one connection out to the relay and proves it
// holds a node key; floors then call <relay>/k/<node key>/v1/call, or open a line there, as if the seat had its own
// address. The relay only passes bytes. It cannot take what the seat earns: vouchers name the node, and the program pays the node's own wallet.
import { createServer, request as httpRequest, Agent, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import type { Duplex } from 'node:stream';
import { PublicKey } from '@solana/web3.js';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { ed25519Verify, type Sign } from '../keys.ts';
import { serveLine, type Reply } from '../line.ts';
import { askHeaders, unpackAsk } from '../seat/ask.ts';

/** The team's relay. Anyone can run another with `quorum relay`. */
export const RELAY_URL = 'https://relay.quorumchamber.com';

const MAX_BODY = 256 * 1024;
const MAX_PENDING = 256;
const PING_MS = 25_000;

/** What a seat signs with its node key to take the path for that key. The nonce is fresh for every connection. */
export const attachMessage = (nonce: string) => Buffer.from(`quorum relay attach ${nonce}`);

/** The public address floors use for a seat attached to `relay` with `nodeKey`. */
export const relayEndpoint = (relay: string, nodeKey: PublicKey) => `${relay.replace(/\/$/, '')}/k/${nodeKey.toBase58()}`;

/** The relay behind an endpoint written by `relayEndpoint`, if that is what it is. */
export function relayOf(endpoint: string, nodeKey: PublicKey): string | null {
  const tail = `/k/${nodeKey.toBase58()}`;
  return endpoint.endsWith(tail) ? endpoint.slice(0, -tail.length) : null;
}

type Head = Record<string, string>;
/** `raw` on the first two: this side can read calls as bytes. Both must say it, so either side can be an older version. */
type Frame =
  | { t: 'challenge'; nonce: string; raw?: boolean }
  | { t: 'hello'; key: string; sig: string; raw?: boolean }
  | { t: 'ready'; path: string }
  | { t: 'req'; id: number; method: string; path: string; headers: Head }
  | { t: 'res'; id: number; status: number; headers: Head };
type Call = Extract<Frame, { t: 'req' | 'res' }>;

/**
 * A call on the wire. As bytes: the length of the head in four bytes, the head as JSON, then the body untouched. The older
 * way puts the body inside the JSON in base64, a third larger.
 */
export function pack(f: Call, body: Uint8Array, raw: boolean): string | Buffer {
  if (!raw) return JSON.stringify({ ...f, body: Buffer.from(body.buffer, body.byteOffset, body.byteLength).toString('base64') });
  const head = Buffer.from(JSON.stringify(f)), size = Buffer.alloc(4);
  size.writeUInt32LE(head.length);
  return Buffer.concat([size, head, body]);
}

/** The frame in a message, and the body that came with it. Throws on anything that is not one. */
export function unpack(data: RawData, binary: boolean): { f: Frame; body: Buffer } {
  const b = Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? Buffer.from(data) : data;
  if (!binary) {
    const { body, ...f } = JSON.parse(b.toString()) as Frame & { body?: string };
    return { f: f as Frame, body: Buffer.from(body ?? '', 'base64') };
  }
  const end = 4 + b.readUInt32LE(0);
  if (end > b.length) throw new Error('the head runs past the end');
  return { f: JSON.parse(b.toString('utf8', 4, end)) as Frame, body: b.subarray(end) };
}

/** Only the protocol's own headers cross the relay, both ways. */
function passHeaders(h: IncomingMessage['headers']): Head {
  const out: Head = {};
  for (const [k, v] of Object.entries(h)) {
    if (v === undefined) continue;
    if (k === 'content-type' || k.startsWith('x-quorum-')) out[k] = Array.isArray(v) ? v.join(', ') : v;
  }
  return out;
}

function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let n = 0;
    req.on('data', (c: Buffer) => {
      n += c.length;
      if (n > max) {
        reject(new Error('body too large'));
        req.destroy();
      } else parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown) {
  if (res.headersSent) return res.end();
  const b = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': b.length });
  res.end(b);
}

type Passed = Reply & { headers: Head };
type Pending = { done: (r: Passed) => void; timer: NodeJS.Timeout };
type Attached = { ws: WebSocket; raw: boolean; pending: Map<number, Pending>; next: number; since: number; served: number };

const SEAT_PATH = /^\/k\/([1-9A-HJ-NP-Za-km-z]{32,44})(\/.*)$/;
const NOT_HERE = 'that seat is not connected to this relay';
const failed = (status: number, error: string): Passed => ({ status, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ error })) });

export type RelayOptions = { host?: string; port?: number; timeoutMs?: number };

export class Relay {
  readonly seats = new Map<string, Attached>();
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 2 * MAX_BODY });
  private server: Server | null = null;
  readonly started = Date.now();
  forwarded = 0;

  constructor(readonly o: RelayOptions = {}) {}

  async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://relay');
    if (req.method === 'GET' && (url.pathname === '/healthz' || url.pathname === '/')) {
      return send(res, 200, { ok: true, seats: this.seats.size, forwarded: this.forwarded, upSecs: Math.round((Date.now() - this.started) / 1000) });
    }
    const m = SEAT_PATH.exec(url.pathname);
    if (!m) return send(res, 404, { error: 'not found' });
    const seat = this.seats.get(m[1]);
    if (!seat) return send(res, 503, { error: NOT_HERE });
    let body: Buffer;
    try {
      body = await readBody(req, MAX_BODY);
    } catch {
      return send(res, 413, { error: 'body too large' });
    }
    const r = await this.pass(seat, req.method ?? 'GET', m[2] + url.search, passHeaders(req.headers), body);
    if (res.headersSent) return;
    res.writeHead(r.status, { ...r.headers, 'content-length': r.body.length });
    res.end(r.body);
  }

  /** One call to a seat and what came back, or why nothing did. */
  private pass(seat: Attached | undefined, method: string, path: string, headers: Head, body: Uint8Array): Promise<Passed> {
    if (!seat) return Promise.resolve(failed(503, NOT_HERE));
    if (seat.pending.size >= MAX_PENDING) return Promise.resolve(failed(503, 'that seat is busy'));
    return new Promise((done) => {
      const id = seat.next++;
      const timer = setTimeout(() => {
        seat.pending.delete(id);
        done(failed(504, 'the seat did not answer in time'));
      }, this.o.timeoutMs ?? 15_000);
      seat.pending.set(id, { done, timer });
      seat.ws.send(pack({ t: 'req', id, method, path, headers }, body, seat.raw));
    });
  }

  private upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const url = new URL(req.url ?? '/', 'http://relay');
    if (url.pathname === '/v1/attach') return this.wss.handleUpgrade(req, socket, head, (ws) => this.attach(ws));
    const m = SEAT_PATH.exec(url.pathname);
    if (m?.[2] !== '/v1/line') return void socket.end('HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n');
    // The seat hears each call the way it always has, so one that knows nothing of lines can be on the other side.
    const tab = url.searchParams.get('tab') ?? '';
    this.wss.handleUpgrade(req, socket, head, (ws) => serveLine(ws, (voucher, b) => {
      const { seats, body } = unpackAsk(b);
      return this.pass(this.seats.get(m[1]), 'POST', '/v1/call', askHeaders(tab, voucher, seats), body);
    }));
  }

  private attach(ws: WebSocket) {
    const nonce = randomBytes(16).toString('hex');
    let me: Attached | null = null;
    let key = '';
    let alive = true;
    const hello = setTimeout(() => ws.close(4000, 'no hello'), 10_000);
    const ping = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
    }, PING_MS);
    ws.on('pong', () => (alive = true));
    ws.on('message', (data: RawData, binary: boolean) => {
      let f: Frame, body: Buffer;
      try {
        ({ f, body } = unpack(data, binary));
      } catch {
        return ws.close(4003, 'bad frame');
      }
      if (!me) {
        if (f.t !== 'hello') return ws.close(4003, 'say hello first');
        let pk: PublicKey;
        try {
          pk = new PublicKey(f.key);
        } catch {
          return ws.close(4001, 'bad key');
        }
        if (!ed25519Verify(pk.toBytes(), attachMessage(nonce), Buffer.from(f.sig, 'base64'))) return ws.close(4001, 'bad signature');
        clearTimeout(hello);
        key = pk.toBase58();
        const old = this.seats.get(key);
        if (old) old.ws.close(4002, 'replaced by a newer connection');
        me = { ws, raw: f.raw === true, pending: new Map(), next: 1, since: Date.now(), served: 0 };
        this.seats.set(key, me);
        const ready: Frame = { t: 'ready', path: `/k/${key}` };
        return ws.send(JSON.stringify(ready));
      }
      if (f.t !== 'res') return;
      const p = me.pending.get(f.id);
      if (!p) return;
      me.pending.delete(f.id);
      clearTimeout(p.timer);
      me.served++;
      this.forwarded++;
      const headers: Head = {};
      for (const [k, v] of Object.entries(f.headers ?? {})) if (k === 'content-type' || k.startsWith('x-quorum-')) headers[k] = v;
      p.done({ status: f.status, headers, body });
    });
    ws.on('close', () => {
      clearTimeout(hello);
      clearInterval(ping);
      if (!me) return;
      if (this.seats.get(key) === me) this.seats.delete(key);
      for (const p of me.pending.values()) {
        clearTimeout(p.timer);
        p.done(failed(502, 'the seat disconnected'));
      }
      me.pending.clear();
    });
    ws.on('error', () => ws.terminate());
    const challenge: Frame = { t: 'challenge', nonce, raw: true };
    ws.send(JSON.stringify(challenge));
  }

  listen(): Promise<string> {
    const host = this.o.host ?? '127.0.0.1';
    this.server = createServer((req, res) => {
      this.handle(req, res).catch((e) => send(res, 500, { error: (e as Error).message }));
    });
    this.server.keepAliveTimeout = 30_000;
    this.server.on('upgrade', (req, socket, head) => this.upgrade(req, socket, head));
    return new Promise((resolve) => {
      this.server!.listen(this.o.port ?? 0, host, () => {
        const a = this.server!.address();
        resolve(`http://${host}:${typeof a === 'object' && a ? a.port : this.o.port}`);
      });
    });
  }

  close(): Promise<void> {
    for (const c of this.wss.clients) c.terminate();
    this.wss.close();
    return new Promise((r) => (this.server ? this.server.close(() => r()) : r()));
  }
}

export type AttachOptions = {
  relay: string;
  /** The seat's own server, reachable only from this machine. */
  local: string;
  key: PublicKey;
  sign: Sign;
  onState?: (state: string) => void;
};

/** Keep a seat connected to a relay, passing each call to the seat's local server. Reconnects until stopped. */
export function attach(o: AttachOptions) {
  const agent = new Agent({ keepAlive: true, maxSockets: 32 });
  const base = new URL(o.local);
  const wsUrl = `${o.relay.replace(/\/$/, '').replace(/^http/, 'ws')}/v1/attach`;
  let stopped = false;
  let ws: WebSocket | null = null;
  let wait = 1000;
  let resolveReady: (url: string) => void;
  const ready = new Promise<string>((r) => (resolveReady = r));

  const forward = (f: Extract<Frame, { t: 'req' }>, body: Buffer) =>
    new Promise<{ f: Call; body: Buffer }>((resolve) => {
      const req = httpRequest(
        { agent, host: base.hostname, port: base.port, method: f.method, path: f.path, headers: { ...f.headers, 'content-length': body.length } },
        (res) => {
          const parts: Buffer[] = [];
          res.on('data', (c: Buffer) => parts.push(c));
          res.on('end', () => resolve({ f: { t: 'res', id: f.id, status: res.statusCode ?? 502, headers: passHeaders(res.headers) }, body: Buffer.concat(parts) }));
        },
      );
      req.on('error', (e) => resolve({ f: { t: 'res', id: f.id, status: 502, headers: { 'content-type': 'application/json' } }, body: Buffer.from(JSON.stringify({ error: e.message })) }));
      req.end(body);
    });

  const connect = () => {
    if (stopped) return;
    o.onState?.(`connecting to ${o.relay}`);
    const sock = new WebSocket(wsUrl, { maxPayload: 2 * MAX_BODY });
    ws = sock;
    let raw = false;
    sock.on('message', async (data: RawData, binary: boolean) => {
      let f: Frame, body: Buffer;
      try {
        ({ f, body } = unpack(data, binary));
      } catch {
        return;
      }
      if (f.t === 'challenge') {
        raw = f.raw === true;
        const hello: Frame = { t: 'hello', key: o.key.toBase58(), sig: Buffer.from(o.sign(attachMessage(f.nonce))).toString('base64'), raw };
        sock.send(JSON.stringify(hello));
      } else if (f.t === 'ready') {
        wait = 1000;
        const url = `${o.relay.replace(/\/$/, '')}${f.path}`;
        o.onState?.(`attached: floors reach this seat at ${url}`);
        resolveReady(url);
      } else if (f.t === 'req') {
        const out = await forward(f, body);
        if (sock.readyState === WebSocket.OPEN) sock.send(pack(out.f, out.body, raw));
      }
    });
    sock.on('close', (code, reason) => {
      if (stopped) return;
      o.onState?.(`relay connection closed (${code}${reason.length ? ` ${reason}` : ''}); retrying in ${Math.round(wait / 1000)} s`);
      setTimeout(connect, wait);
      wait = Math.min(wait * 2, 30_000);
    });
    sock.on('error', () => sock.terminate());
  };
  connect();

  return {
    ready,
    stop() {
      stopped = true;
      ws?.close();
      agent.destroy();
    },
  };
}
