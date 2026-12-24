// Taking seats from the browser. The machine that serves has its own node key; the wallet signs once, and that one
// transaction registers the machine, writes its seats and leaves the node key a little SOL for payout fees. The
// instructions mirror node/src/chain/program.ts; node/test/web-claim.test.ts holds the two together.
import { b58decode, b58encode } from './b58';
import { brand } from './brand';
import { ATA_PROGRAM, OPEN_MODEL, TOKEN_PROGRAM, accounts, programAddress, rpc, text, view, whole } from './chain';
import { joinBytes, unsigned, type Ix } from './tx';

export const RELAY = 'https://relay.quorumchamber.com';
/** Left with a node key that has none: enough for the first payouts, whose accounts and fees it pays for. */
export const FEE_LAMPORTS = 10_000_000n;
export const ENOUGH = 5_000_000;
const SYSTEM = new Uint8Array(32);

export const relayAddress = (nodeKey: string) => `${RELAY}/k/${nodeKey}`;

export const disc = async (name: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', text(`global:${name}`) as BufferSource)).slice(0, 8);
export const u32 = (n: number) => { const b = new Uint8Array(4); view(b).setUint32(0, n, true); return b; };
export const u64 = (n: bigint) => { const b = new Uint8Array(8); view(b).setBigUint64(0, n, true); return b; };
const vec = (b: Uint8Array) => joinBytes(u32(b.length), b);
const some = (b: Uint8Array) => joinBytes(Uint8Array.of(1), b);
const NONE = Uint8Array.of(0);

export const hasSeat = (map: Uint8Array, i: number) => ((map[i >> 3] ?? 0) & (1 << (i & 7))) !== 0;
export function seatBits(seats: Iterable<number>, total: number): Uint8Array {
  const b = new Uint8Array(Math.ceil(total / 8));
  for (const s of seats) b[s >> 3] |= 1 << (s & 7);
  return b;
}

export type Places = { program: Uint8Array; config: Uint8Array; model: Uint8Array; node: Uint8Array; tokens: Uint8Array };

export async function places(wallet: Uint8Array, mint: string, modelId: number = OPEN_MODEL): Promise<Places> {
  const program = b58decode(brand.programId), model = await programAddress([text('model'), Uint8Array.of(modelId & 0xff, modelId >> 8)], program);
  const [config, node, tokens] = await Promise.all([
    programAddress([text('config')], program),
    programAddress([text('node'), model, wallet], program),
    programAddress([wallet, b58decode(TOKEN_PROGRAM), b58decode(mint)], b58decode(ATA_PROGRAM)),
  ]);
  return { program, config, model, node, tokens };
}

export type Order = {
  wallet: Uint8Array;
  nodeKey: Uint8Array;
  seats: Iterable<number>;
  total: number;
  /** The wallet's node as it stands, if it has one: it is moved to this machine instead of registered. */
  now: { nodeKey: Uint8Array; endpoint: string } | null;
  /** Lamports for the node key. */
  fee: bigint;
};

export async function claimIxs(at: Places, o: Order): Promise<Ix[]> {
  const endpoint = text(relayAddress(b58encode(o.nodeKey))), out: Ix[] = [], me = { key: o.wallet, signer: true };
  if (!o.now) {
    out.push({
      program: at.program, data: joinBytes(await disc('register_node'), o.nodeKey, vec(endpoint), Uint8Array.of(0)),
      metas: [{ ...me, writable: true }, { key: at.config, writable: true }, { key: at.model, writable: true }, { key: at.node, writable: true }, { key: SYSTEM }],
    });
  } else if (b58encode(o.now.nodeKey) !== b58encode(o.nodeKey) || o.now.endpoint !== relayAddress(b58encode(o.nodeKey))) {
    out.push({
      program: at.program, data: joinBytes(await disc('update_node'), some(o.nodeKey), some(vec(endpoint)), NONE, some(Uint8Array.of(1))),
      metas: [me, { key: at.node, writable: true }],
    });
  }
  out.push({
    program: at.program, data: joinBytes(await disc('set_seats'), u32(0), vec(seatBits(o.seats, o.total))),
    metas: [me, { key: at.config }, { key: at.model, writable: true }, { key: at.node, writable: true }, { key: at.tokens }],
  });
  if (o.fee > 0n) out.push({ program: SYSTEM, data: joinBytes(u32(2), u64(o.fee)), metas: [{ ...me, writable: true }, { key: o.nodeKey, writable: true }] });
  return out;
}

export type Standing = {
  name: string;
  /** What the model's weights have to add up to. */
  root: Uint8Array;
  total: number;
  perRing: number;
  /** Bitmap of the front bench. */
  front: Uint8Array;
  held: number;
  perSeat: number;
  frontMin: number;
  lamports: number;
  /** What the machine's key needs from the wallet to pay for its first payouts. */
  fee: bigint;
  /** `settled`: what the program has paid this wallet for its seats so far, in micro USDC. */
  node: { nodeKey: Uint8Array; endpoint: string; seats: number[]; settled: bigint } | null;
};

function readNode(b: Uint8Array): NonNullable<Standing['node']> {
  const d = view(b), nodeKey = b.slice(40, 72);
  let at = 104;
  const len = d.getUint32(at, true), endpoint = new TextDecoder().decode(b.slice(at + 4, at + 4 + len));
  at += 4 + len + 1;
  const size = d.getUint32(at, true), map = b.slice(at + 4, at + 4 + size);
  return { nodeKey, endpoint, seats: Array.from({ length: map.length * 8 }, (_, i) => i).filter((i) => hasSeat(map, i)), settled: d.getBigUint64(at + 4 + size + 9, true) };
}

export async function standing(wallet: Uint8Array, nodeKey: Uint8Array, at: Places, signal?: AbortSignal): Promise<Standing> {
  const [config, model, node, tokens, me, machine] = await accounts([at.config, at.model, at.node, at.tokens, wallet, nodeKey], signal);
  if (!config || !model) throw new Error('the public RPC did not answer');
  const c = view(config.data), m = view(model.data), name = model.data.slice(10, 42);
  const layers = m.getUint16(74, true), dense = m.getUint16(76, true), experts = m.getUint16(78, true);
  return {
    name: new TextDecoder().decode(name.slice(0, name.indexOf(0) < 0 ? 32 : name.indexOf(0))), root: model.data.slice(42, 74), total: (layers - dense) * experts, perRing: experts,
    front: model.data.slice(94, 94 + m.getUint32(90, true)),
    held: tokens && tokens.data.length >= 72 ? whole(view(tokens.data).getBigUint64(64, true)) : 0,
    perSeat: whole(c.getBigUint64(152, true)), frontMin: whole(c.getBigUint64(160, true)),
    lamports: me?.lamports ?? 0, fee: (machine?.lamports ?? 0) >= ENOUGH ? 0n : FEE_LAMPORTS, node: node ? readNode(node.data) : null,
  };
}

/** The seats this wallet may take: every seat, less the front bench unless it holds enough for it. */
export const allowed = (s: Standing): number[] => Array.from({ length: s.total }, (_, i) => i).filter((i) => s.held >= s.frontMin || !hasSeat(s.front, i));
export const most = (s: Standing): number => Math.min(allowed(s).length, Math.floor(s.held / s.perSeat));

/** `count` seats: `first` if one was asked for, then the ones in `like`, keenest first, the ones the wallet already has, then a row that starts at `first` or where its own bytes point, so that wallets spread over the model. Two holders of a seat split its calls, so the ones in `taken` come after the free ones. */
export function pick(s: Standing, wallet: Uint8Array, count: number, first: number | null = null, like: number[] = [], taken: ReadonlySet<number> = new Set()): number[] {
  const may = allowed(s), asked = first === null ? -1 : may.indexOf(first), has = (s.node?.seats ?? []).filter((x) => may.includes(x));
  const from = asked >= 0 ? asked : view(wallet).getUint32(0, true) % Math.max(1, may.length);
  const freeFirst = (v: number[]) => [...v.filter((x) => !taken.has(x)), ...v.filter((x) => taken.has(x))];
  return [...new Set([...(asked >= 0 ? [may[asked]] : []), ...freeFirst(like.filter((x) => may.includes(x))), ...has, ...freeFirst(may.map((_, i) => may[(from + i) % may.length]))])].slice(0, count).sort((a, b) => a - b);
}

export const base64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

/** `fee`: what the node key is left with, which is less than was asked for when the wallet can't spare it. */
export type Ready = { tx: Uint8Array; cost: number; fee: bigint };
const WHY: Record<number, string> = {
  6018: 'This wallet does not hold the token.',
  6019: 'This wallet does not hold enough for that many seats.',
  6020: 'One of those seats is on the front bench, and this wallet does not hold enough for it.',
};
const SHORT = 'This wallet does not have enough SOL. About 0.003 covers the claim.';
/** An account on Solana has to keep its rent, and a new one has to be given it. A little over, for the network fee. */
const RENT = 890_880, KEEP = RENT + 20_000;

type Tried = { value: { err: unknown; logs: string[] | null; accounts: ({ lamports: number } | null)[] | null } };

/** The transaction ready to sign, tried on the chain first: what it would cost this wallet, or why it would fail. */
export async function prepare(at: Places, o: Order, had: number, signal?: AbortSignal): Promise<Ready> {
  const { value } = await rpc<{ value: { blockhash: string } }>('getLatestBlockhash', [{ commitment: 'confirmed' }], signal);
  const attempt = async (fee: bigint): Promise<Ready> => {
    const tx = unsigned(o.wallet, await claimIxs(at, { ...o, fee }), value.blockhash);
    // The blockhash is replaced for the trial alone: the server that answers it may not have seen ours yet.
    const sim = await rpc<Tried>('simulateTransaction', [base64(tx), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed', encoding: 'base64', accounts: { encoding: 'base64', addresses: [b58encode(o.wallet)] } }], signal);
    if (sim.value.err) {
      const all = `${JSON.stringify(sim.value.err)}\n${(sim.value.logs ?? []).join('\n')}`;
      const code = parseInt(/custom program error: 0x([0-9a-f]+)/.exec(all)?.[1] ?? '0', 16);
      if (WHY[code]) throw new Error(WHY[code]);
      throw new Error(code === 1 || /insufficient|AccountNotFound|InvalidAccountForFee/i.test(all) ? SHORT : 'The program would refuse this right now. Read the wallet again and retry.');
    }
    return { tx, cost: had - (sim.value.accounts?.[0]?.lamports ?? had), fee };
  };
  try {
    return await attempt(o.fee);
  } catch (e) {
    if (o.fee === 0n || (e as Error).message !== SHORT) throw e;
  }
  // Enough for the seats but not for the node key as well: the key gets what is left over, or is topped up later.
  const bare = await attempt(0n), spare = had - bare.cost - KEEP;
  return spare < KEEP ? bare : attempt(BigInt(spare)).catch(() => bare);
}

/** Waits until the chain has the transaction. Throws if it failed there, or if it never arrived. */
export async function landed(signature: Uint8Array, tries = 45, everyMs = 1500): Promise<string> {
  const sig = b58encode(signature);
  for (let i = 0; i < tries; i++) {
    const st = await rpc<{ value: ({ err: unknown; confirmationStatus: string } | null)[] }>('getSignatureStatuses', [[sig]]).then((r) => r.value[0], () => null);
    if (st?.err) throw new Error('Solana refused the transaction, so nothing changed.');
    if (st && st.confirmationStatus !== 'processed') return sig;
    await new Promise((r) => setTimeout(r, everyMs));
  }
  throw new Error('Solana has not confirmed it yet. Read the wallet again before you retry.');
}
