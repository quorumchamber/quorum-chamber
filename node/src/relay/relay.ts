// A relay lets a seat answer from behind a home router. The seat opens one connection out to the relay and proves it
// holds a node key; floors then call <relay>/k/<node key>/v1/call as if the seat had its own address. The relay only
// passes bytes. It cannot take what the seat earns: vouchers name the node, and the program pays the node's own wallet.
import { createServer, request as httpRequest, Agent, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import type { Duplex } from 'node:stream';
import { PublicKey } from '@solana/web3.js';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { ed25519Verify, type Sign } from '../keys.ts';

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
type Frame =
  | { t: 'challenge'; nonce: string }
  | { t: 'hello'; key: string; sig: string }
  | { t: 'ready'; path: string }
  | { t: 'req'; id: number; method: string; path: string; headers: Head; body: string }
  | { t: 'res'; id: number; status: number; headers: Head; body: string };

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

type Pending = { res: ServerResponse; timer: NodeJS.Timeout };
type Attached = { ws: WebSocket; pending: Map<number, Pending>; next: number; since: number; served: number };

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
    const m = /^\/k\/([1-9A-HJ-NP-Za-km-z]{32,44})(\/.*)$/.exec(url.pathname);
    if (!m) return send(res, 404, { error: 'not found' });
    const seat = this.seats.get(m[1]);
    if (!seat) return send(res, 503, { error: 'that seat is not connected to this relay' });
    if (seat.pending.size >= MAX_PENDING) return send(res, 503, { error: 'that seat is busy' });
    let body: Buffer;
    try {
      body = await readBody(req, MAX_BODY);
    } catch {
      return send(res, 413, { error: 'body too large' });
    }
    const id = seat.next++;
    const timer = setTimeout(() => {
      seat.pending.delete(id);
      send(res, 504, { error: 'the seat did not answer in time' });
    }, this.o.timeoutMs ?? 15_000);
    seat.pending.set(id, { res, timer });
    const frame: Frame = { t: 'req', id, method: req.method ?? 'GET', path: m[2] + url.search, headers: passHeaders(req.headers), body: body.toString('base64') };
    seat.ws.send(JSON.stringify(frame));
  }

  private upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    if (new URL(req.url ?? '/', 'http://relay').pathname !== '/v1/attach') return socket.destroy();
    this.wss.handleUpgrade(req, socket, head, (ws) => this.attach(ws));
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
    ws.on('message', (data: RawData) => {
      let f: Frame;
      try {
        f = JSON.parse(data.toString());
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
        me = { ws, pending: new Map(), next: 1, since: Date.now(), served: 0 };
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
      const body = Buffer.from(f.body, 'base64');
      const headers: Head = {};
      for (const [k, v] of Object.entries(f.headers ?? {})) if (k === 'content-type' || k.startsWith('x-quorum-')) headers[k] = v;
      if (p.res.headersSent) return;
      p.res.writeHead(f.status, { ...headers, 'content-length': body.length });
      p.res.end(body);
    });
    ws.on('close', () => {
      clearTimeout(hello);
      clearInterval(ping);
      if (!me) return;
      if (this.seats.get(key) === me) this.seats.delete(key);
      for (const p of me.pending.values()) {
        clearTimeout(p.timer);
        send(p.res, 502, { error: 'the seat disconnected' });
      }
      me.pending.clear();
    });
    ws.on('error', () => ws.terminate());
    const challenge: Frame = { t: 'challenge', nonce };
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
    for (const s of this.seats.values()) s.ws.terminate();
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

  const forward = (f: Extract<Frame, { t: 'req' }>) =>
    new Promise<Frame>((resolve) => {
      const body = Buffer.from(f.body, 'base64');
      const req = httpRequest(
        { agent, host: base.hostname, port: base.port, method: f.method, path: f.path, headers: { ...f.headers, 'content-length': body.length } },
        (res) => {
          const parts: Buffer[] = [];
          res.on('data', (c: Buffer) => parts.push(c));
          res.on('end', () => resolve({ t: 'res', id: f.id, status: res.statusCode ?? 502, headers: passHeaders(res.headers), body: Buffer.concat(parts).toString('base64') }));
        },
      );
      req.on('error', (e) => resolve({ t: 'res', id: f.id, status: 502, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ error: e.message })).toString('base64') }));
      req.end(body);
    });

  const connect = () => {
    if (stopped) return;
    o.onState?.(`connecting to ${o.relay}`);
    const sock = new WebSocket(wsUrl, { maxPayload: 2 * MAX_BODY });
    ws = sock;
    sock.on('message', async (data: RawData) => {
      let f: Frame;
      try {
        f = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (f.t === 'challenge') {
        const hello: Frame = { t: 'hello', key: o.key.toBase58(), sig: Buffer.from(o.sign(attachMessage(f.nonce))).toString('base64') };
        sock.send(JSON.stringify(hello));
      } else if (f.t === 'ready') {
        wait = 1000;
        const url = `${o.relay.replace(/\/$/, '')}${f.path}`;
        o.onState?.(`attached: floors reach this seat at ${url}`);
        resolveReady(url);
      } else if (f.t === 'req') {
        const out = await forward(f);
        if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify(out));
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
