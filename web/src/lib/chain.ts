// Reads a wallet's standing straight from Solana in the visitor's browser: what it holds and which seats it has. Public
// RPCs refuse indexed lookups (accounts by owner, accounts by program), so the addresses are derived here and read by
// name, all of them in one request.
import { b58decode, b58encode } from './b58';
import { brand } from './brand';

const RPC = 'https://solana-rpc.publicnode.com';
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const OPEN_MODEL = 2;
/** The live demo's model: its seats look at the demo's answers a second time. */
export const DEMO_MODEL = 3;
/** GLM-5.2 on chain: open to claim since 2026-12-31, held ahead of the floor that will call it. */
export const GLM_MODEL = 1;
/** GLM-4.7-Flash on chain: listed open on 2026-12-31. */
export const FLASH_MODEL = 4;

const P = (1n << 255n) - 19n;
const mod = (a: bigint) => ((a % P) + P) % P;
function pow(base: bigint, exp: bigint): bigint {
  let r = 1n, b = mod(base);
  for (let e = exp; e > 0n; e >>= 1n) {
    if (e & 1n) r = (r * b) % P;
    b = (b * b) % P;
  }
  return r;
}
const D = mod(-121665n * pow(121666n, P - 2n));

/** Whether 32 bytes decode to a point on ed25519. A program address must not. */
export function onCurve(key: Uint8Array): boolean {
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? key[i] & 0x7f : key[i]);
  const y2 = mod(y * y);
  const square = mod((y2 - 1n) * (D * y2 + 1n));
  return square === 0n || pow(square, (P - 1n) / 2n) === 1n;
}

export const text = (s: string) => new TextEncoder().encode(s);

export async function programAddress(seeds: Uint8Array[], program: Uint8Array): Promise<Uint8Array> {
  const parts = [...seeds, new Uint8Array(1), program, text('ProgramDerivedAddress')];
  const buf = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0, bumpAt = 0;
  parts.forEach((p, i) => {
    if (i === seeds.length) bumpAt = at;
    buf.set(p, at);
    at += p.length;
  });
  for (let bump = 255; bump >= 0; bump--) {
    buf[bumpAt] = bump;
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
    if (!onCurve(h)) return h;
  }
  throw new Error('no program address for these seeds');
}

export function walletKey(input: string): Uint8Array | null {
  try {
    const k = b58decode(input.trim());
    return k.length === 32 ? k : null;
  } catch {
    return null;
  }
}

export type Standing = {
  /** Whole tokens held in the wallet's own token account. */
  held: number;
  /** Tokens the program asks for each seat, and for any seat on the front bench. */
  perSeat: number;
  frontMin: number;
  /** Seats this wallet holds on the open model, or null if it has never claimed. */
  seated: number | null;
};

export const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
export const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
export const whole = (v: bigint) => Number(v / 1_000_000n);

/** One call to the public RPC. */
export async function rpc<T>(method: string, params: unknown[], signal?: AbortSignal): Promise<T> {
  const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body || body.error) throw new Error('the public RPC did not answer');
  return body.result as T;
}

export type Raw = { lamports: number; owner: string; data: Uint8Array };

export async function accounts(keys: Uint8Array[], signal?: AbortSignal): Promise<(Raw | null)[]> {
  const { value } = await rpc<{ value: ({ lamports: number; owner: string; data: [string, string] } | null)[] }>('getMultipleAccounts', [keys.map(b58encode), { encoding: 'base64', commitment: 'confirmed' }], signal);
  return value.map((a) => (a ? { lamports: a.lamports, owner: a.owner, data: bytes(a.data[0]) } : null));
}

/** Seat count of a node account: discriminator, three keys, endpoint, region, seat bitmap, count. */
export function seatCountOfNode(b: Uint8Array): number {
  const d = view(b);
  let at = 8 + 3 * 32;
  at += 4 + d.getUint32(at, true) + 1;
  at += 4 + d.getUint32(at, true);
  return d.getUint32(at, true);
}

export async function standing(wallet: Uint8Array, mint: string, signal?: AbortSignal): Promise<Standing> {
  const pid = b58decode(brand.programId);
  const models = await Promise.all([OPEN_MODEL, DEMO_MODEL].map((id) => programAddress([text('model'), Uint8Array.of(id & 0xff, id >> 8)], pid)));
  const keys = await Promise.all([
    programAddress([text('config')], pid),
    programAddress([wallet, b58decode(TOKEN_PROGRAM), b58decode(mint)], b58decode(ATA_PROGRAM)),
    ...models.map((model) => programAddress([text('node'), model, wallet], pid)),
  ]);
  const [config, token, ...nodes] = (await accounts(keys, signal)).map((a) => a?.data ?? null);
  if (!config) throw new Error('the public RPC did not answer');
  const c = view(config);
  return {
    held: token && token.length >= 72 ? whole(view(token).getBigUint64(64, true)) : 0,
    perSeat: whole(c.getBigUint64(152, true)),
    frontMin: whole(c.getBigUint64(160, true)),
    seated: nodes.some(Boolean) ? nodes.reduce((n, node) => n + (node ? seatCountOfNode(node) : 0), 0) : null,
  };
}
