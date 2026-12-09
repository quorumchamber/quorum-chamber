// Hand-written client for the Quorum program: PDAs, account layouts and instruction encodings. It mirrors
// program/programs/quorum/src/lib.rs field for field; test/program.test.ts checks it against the built IDL.
import { createHash } from 'node:crypto';
import { PublicKey, SystemProgram, SYSVAR_INSTRUCTIONS_PUBKEY, TransactionInstruction } from '@solana/web3.js';
import { PROGRAM_ID } from '../brand.ts';

export const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
export const TOKEN_2022_PROGRAM = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
export const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
export const UPGRADEABLE_LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');

export const programId = (): PublicKey => new PublicKey(PROGRAM_ID);

const disc = (ns: string, name: string): Buffer => createHash('sha256').update(`${ns}:${name}`).digest().subarray(0, 8);

export const IX_NAMES = [
  'initialize', 'set_params', 'set_seat_mint', 'propose_admin', 'accept_admin', 'create_model', 'set_front', 'set_model_active',
  'register_node', 'update_node', 'set_seats', 'open_tab', 'top_up', 'redeem', 'request_close', 'close_tab', 'close_slip',
] as const;
export const IX = Object.fromEntries(IX_NAMES.map((n) => [n, disc('global', n)])) as Record<(typeof IX_NAMES)[number], Buffer>;
export const ACCOUNT = { Config: disc('account', 'Config'), Model: disc('account', 'Model'), Node: disc('account', 'Node'), Tab: disc('account', 'Tab'), Slip: disc('account', 'Slip') };

const seed = (s: string) => Buffer.from(s);
const u16le = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u64le = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };

export const pda = {
  config: (pid = programId()) => PublicKey.findProgramAddressSync([seed('config')], pid)[0],
  model: (id: number, pid = programId()) => PublicKey.findProgramAddressSync([seed('model'), u16le(id)], pid)[0],
  node: (model: PublicKey, authority: PublicKey, pid = programId()) => PublicKey.findProgramAddressSync([seed('node'), model.toBuffer(), authority.toBuffer()], pid)[0],
  tab: (payer: PublicKey, id: bigint, pid = programId()) => PublicKey.findProgramAddressSync([seed('tab'), payer.toBuffer(), u64le(id)], pid)[0],
  slip: (tab: PublicKey, node: PublicKey, sessionKey: PublicKey, pid = programId()) =>
    PublicKey.findProgramAddressSync([seed('slip'), tab.toBuffer(), node.toBuffer(), sessionKey.toBuffer()], pid)[0],
  ata: (owner: PublicKey, mint: PublicKey, tokenProgram = TOKEN_PROGRAM) =>
    PublicKey.findProgramAddressSync([owner.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()], ATA_PROGRAM)[0],
  programData: (pid = programId()) => PublicKey.findProgramAddressSync([pid.toBuffer()], UPGRADEABLE_LOADER)[0],
};

class Writer {
  private parts: Buffer[] = [];
  u8(n: number) { this.parts.push(Buffer.from([n])); return this; }
  u16(n: number) { this.parts.push(u16le(n)); return this; }
  u32(n: number) { const b = Buffer.alloc(4); b.writeUInt32LE(n); this.parts.push(b); return this; }
  u64(n: bigint) { this.parts.push(u64le(n)); return this; }
  i64(n: bigint) { const b = Buffer.alloc(8); b.writeBigInt64LE(n); this.parts.push(b); return this; }
  pk(k: PublicKey) { this.parts.push(k.toBuffer()); return this; }
  bytes(b: Uint8Array, len: number) {
    if (b.length !== len) throw new Error(`expected ${len} bytes, got ${b.length}`);
    this.parts.push(Buffer.from(b));
    return this;
  }
  vec(b: Uint8Array) { this.u32(b.length); this.parts.push(Buffer.from(b)); return this; }
  str(s: string) { return this.vec(Buffer.from(s, 'utf8')); }
  opt<T>(v: T | undefined, put: (v: T) => void) { if (v === undefined) this.u8(0); else { this.u8(1); put(v); } return this; }
  done() { return Buffer.concat(this.parts); }
}

class Reader {
  at = 8;
  constructor(private b: Buffer) {}
  u8() { return this.b.readUInt8(this.at++); }
  bool() { return this.u8() === 1; }
  u16() { const v = this.b.readUInt16LE(this.at); this.at += 2; return v; }
  u32() { const v = this.b.readUInt32LE(this.at); this.at += 4; return v; }
  u64() { const v = this.b.readBigUInt64LE(this.at); this.at += 8; return v; }
  i64() { const v = this.b.readBigInt64LE(this.at); this.at += 8; return v; }
  pk() { const v = new PublicKey(this.b.subarray(this.at, this.at + 32)); this.at += 32; return v; }
  bytes(n: number) { const v = Buffer.from(this.b.subarray(this.at, this.at + n)); this.at += n; return v; }
  vec() { return this.bytes(this.u32()); }
  str() { return this.vec().toString('utf8'); }
}

export type Params = {
  closeGraceSecs: bigint; minDeposit: bigint; seatUnit: bigint; frontMin: bigint; pricePerMCalls: bigint;
  tier1Min: bigint; tier1Bp: number; tier2Min: bigint; tier2Bp: number;
};

export type ConfigAccount = Params & {
  admin: PublicKey; pendingAdmin: PublicKey; settleMint: PublicKey; seatMint: PublicKey;
  models: number; nodes: bigint; tabs: bigint; settled: bigint;
};

export type ModelShape = {
  id: number; name: string; weightsRoot: Buffer; layers: number; denseLayers: number; experts: number; topK: number; hidden: number; expertBytes: number;
};

export type ModelAccount = ModelShape & { active: boolean; front: Buffer; frontCount: number; nodes: number; seats: bigint };

export type NodeAccount = {
  authority: PublicKey; nodeKey: PublicKey; model: PublicKey; endpoint: string; region: number; seats: Buffer; seatCount: number; frontCount: number;
  active: boolean; settled: bigint; redeems: bigint; registeredAt: bigint; lastSettledAt: bigint;
};

export type TabAccount = { payer: PublicKey; sessionKey: PublicKey; mint: PublicKey; id: bigint; deposit: bigint; paid: bigint; openedAt: bigint; closingAt: bigint };

export type SlipAccount = { tab: PublicKey; node: PublicKey; sessionKey: PublicKey; redeemed: bigint; usageHash: Buffer };

export const seatCount = (m: Pick<ModelShape, 'layers' | 'denseLayers' | 'experts'>) => (m.layers - m.denseLayers) * m.experts;
export const bitmapLen = (seats: number) => Math.ceil(seats / 8);
export const hasBit = (map: Uint8Array, i: number) => ((map[i >> 3] ?? 0) & (1 << (i & 7))) !== 0;
export function bitsOf(seats: Iterable<number>, len: number): Buffer {
  const b = Buffer.alloc(len);
  for (const s of seats) b[s >> 3] |= 1 << (s & 7);
  return b;
}
export function seatsOf(map: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < map.length * 8; i++) if (hasBit(map, i)) out.push(i);
  return out;
}

const nameBytes = (s: string) => {
  const b = Buffer.alloc(32);
  const src = Buffer.from(s, 'utf8');
  if (src.length > 32) throw new Error('model name is at most 32 bytes');
  src.copy(b);
  return b;
};
const nameOf = (b: Buffer) => b.subarray(0, b.indexOf(0) === -1 ? 32 : b.indexOf(0)).toString('utf8');

function expectDisc(data: Buffer, d: Buffer, name: string) {
  if (data.length < 8 || !data.subarray(0, 8).equals(d)) throw new Error(`not a ${name} account`);
}

export function decodeConfig(data: Buffer): ConfigAccount {
  expectDisc(data, ACCOUNT.Config, 'Config');
  const r = new Reader(data);
  return {
    admin: r.pk(), pendingAdmin: r.pk(), settleMint: r.pk(), seatMint: r.pk(),
    closeGraceSecs: r.i64(), minDeposit: r.u64(), seatUnit: r.u64(), frontMin: r.u64(), pricePerMCalls: r.u64(),
    tier1Min: r.u64(), tier1Bp: r.u16(), tier2Min: r.u64(), tier2Bp: r.u16(), models: r.u16(), nodes: r.u64(), tabs: r.u64(), settled: r.u64(),
  };
}

export function decodeModel(data: Buffer): ModelAccount {
  expectDisc(data, ACCOUNT.Model, 'Model');
  const r = new Reader(data);
  return {
    id: r.u16(), name: nameOf(r.bytes(32)), weightsRoot: r.bytes(32), layers: r.u16(), denseLayers: r.u16(), experts: r.u16(), topK: r.u8(),
    hidden: r.u32(), expertBytes: r.u32(), active: r.bool(), front: r.vec(), frontCount: r.u32(), nodes: r.u32(), seats: r.u64(),
  };
}

export function decodeNode(data: Buffer): NodeAccount {
  expectDisc(data, ACCOUNT.Node, 'Node');
  const r = new Reader(data);
  return {
    authority: r.pk(), nodeKey: r.pk(), model: r.pk(), endpoint: r.str(), region: r.u8(), seats: r.vec(), seatCount: r.u32(), frontCount: r.u32(),
    active: r.bool(), settled: r.u64(), redeems: r.u64(), registeredAt: r.i64(), lastSettledAt: r.i64(),
  };
}

export function decodeTab(data: Buffer): TabAccount {
  expectDisc(data, ACCOUNT.Tab, 'Tab');
  const r = new Reader(data);
  return { payer: r.pk(), sessionKey: r.pk(), mint: r.pk(), id: r.u64(), deposit: r.u64(), paid: r.u64(), openedAt: r.i64(), closingAt: r.i64() };
}

export function decodeSlip(data: Buffer): SlipAccount {
  expectDisc(data, ACCOUNT.Slip, 'Slip');
  const r = new Reader(data);
  return { tab: r.pk(), node: r.pk(), sessionKey: r.pk(), redeemed: r.u64(), usageHash: r.bytes(32) };
}

/** Byte offset of Node.model, for listing one model's nodes with a memcmp filter. */
export const NODE_MODEL_OFFSET = 8 + 32 + 32;

type Meta = [PublicKey, boolean, boolean];
const ix = (data: Buffer, metas: Meta[], pid = programId()) =>
  new TransactionInstruction({ programId: pid, keys: metas.map(([pubkey, isSigner, isWritable]) => ({ pubkey, isSigner, isWritable })), data });

function params(w: Writer, p: Params) {
  return w.i64(p.closeGraceSecs).u64(p.minDeposit).u64(p.seatUnit).u64(p.frontMin).u64(p.pricePerMCalls).u64(p.tier1Min).u16(p.tier1Bp).u64(p.tier2Min).u16(p.tier2Bp);
}

/** An optional account Anchor leaves out is passed as the program id itself. */
const optional = (k: PublicKey | undefined, pid: PublicKey): Meta => [k ?? pid, false, false];

export const ins = {
  initialize(admin: PublicKey, settleMint: PublicKey, p: Params, pid = programId()) {
    const data = params(new Writer().bytes(IX.initialize, 8), p).done();
    return ix(data, [[admin, true, true], [pid, false, false], [pda.programData(pid), false, false], [pda.config(pid), false, true], [settleMint, false, false], [SystemProgram.programId, false, false]], pid);
  },

  setParams(admin: PublicKey, p: Params, pid = programId()) {
    return ix(params(new Writer().bytes(IX.set_params, 8), p).done(), [[admin, true, false], [pda.config(pid), false, true]], pid);
  },

  proposeAdmin(admin: PublicKey, next: PublicKey, pid = programId()) {
    return ix(new Writer().bytes(IX.propose_admin, 8).pk(next).done(), [[admin, true, false], [pda.config(pid), false, true]], pid);
  },

  acceptAdmin(pendingAdmin: PublicKey, pid = programId()) {
    return ix(new Writer().bytes(IX.accept_admin, 8).done(), [[pendingAdmin, true, false], [pda.config(pid), false, true]], pid);
  },

  setSeatMint(admin: PublicKey, seatMint: PublicKey, pid = programId()) {
    return ix(new Writer().bytes(IX.set_seat_mint, 8).done(), [[admin, true, false], [pda.config(pid), false, true], [seatMint, false, false]], pid);
  },

  createModel(admin: PublicKey, m: ModelShape, pid = programId()) {
    const data = new Writer().bytes(IX.create_model, 8).u16(m.id).bytes(nameBytes(m.name), 32).bytes(m.weightsRoot, 32)
      .u16(m.layers).u16(m.denseLayers).u16(m.experts).u8(m.topK).u32(m.hidden).u32(m.expertBytes).done();
    return ix(data, [[admin, true, true], [pda.config(pid), false, true], [pda.model(m.id, pid), false, true], [SystemProgram.programId, false, false]], pid);
  },

  setFront(admin: PublicKey, modelId: number, offset: number, bits: Uint8Array, pid = programId()) {
    const data = new Writer().bytes(IX.set_front, 8).u32(offset).vec(bits).done();
    return ix(data, [[admin, true, false], [pda.config(pid), false, false], [pda.model(modelId, pid), false, true]], pid);
  },

  setModelActive(admin: PublicKey, modelId: number, active: boolean, pid = programId()) {
    const data = new Writer().bytes(IX.set_model_active, 8).u8(active ? 1 : 0).done();
    return ix(data, [[admin, true, false], [pda.config(pid), false, false], [pda.model(modelId, pid), false, true]], pid);
  },

  registerNode(authority: PublicKey, modelId: number, nodeKey: PublicKey, endpoint: string, region: number, pid = programId()) {
    const model = pda.model(modelId, pid);
    const data = new Writer().bytes(IX.register_node, 8).pk(nodeKey).str(endpoint).u8(region).done();
    return ix(data, [[authority, true, true], [pda.config(pid), false, true], [model, false, true], [pda.node(model, authority, pid), false, true], [SystemProgram.programId, false, false]], pid);
  },

  updateNode(authority: PublicKey, modelId: number, a: { nodeKey?: PublicKey; endpoint?: string; region?: number; active?: boolean }, pid = programId()) {
    const w = new Writer().bytes(IX.update_node, 8);
    w.opt(a.nodeKey, (k) => w.pk(k));
    w.opt(a.endpoint, (s) => w.str(s));
    w.opt(a.region, (r) => w.u8(r));
    w.opt(a.active, (v) => w.u8(v ? 1 : 0));
    return ix(w.done(), [[authority, true, false], [pda.node(pda.model(modelId, pid), authority, pid), false, true]], pid);
  },

  setSeats(authority: PublicKey, modelId: number, offset: number, bits: Uint8Array, holderTokens: PublicKey | undefined, pid = programId()) {
    const model = pda.model(modelId, pid);
    const data = new Writer().bytes(IX.set_seats, 8).u32(offset).vec(bits).done();
    return ix(data, [[authority, true, false], [pda.config(pid), false, false], [model, false, true], [pda.node(model, authority, pid), false, true], optional(holderTokens, pid)], pid);
  },

  openTab(payer: PublicKey, mint: PublicKey, id: bigint, deposit: bigint, sessionKey: PublicKey, pid = programId()) {
    const tab = pda.tab(payer, id, pid);
    const data = new Writer().bytes(IX.open_tab, 8).u64(id).u64(deposit).pk(sessionKey).done();
    return ix(data, [
      [payer, true, true], [pda.config(pid), false, true], [tab, false, true], [mint, false, false], [pda.ata(payer, mint), false, true],
      [pda.ata(tab, mint), false, true], [TOKEN_PROGRAM, false, false], [ATA_PROGRAM, false, false], [SystemProgram.programId, false, false],
    ], pid);
  },

  topUp(payer: PublicKey, tab: PublicKey, mint: PublicKey, amount: bigint, pid = programId()) {
    const data = new Writer().bytes(IX.top_up, 8).u64(amount).done();
    return ix(data, [[payer, true, false], [tab, false, true], [mint, false, false], [pda.ata(payer, mint), false, true], [pda.ata(tab, mint), false, true], [TOKEN_PROGRAM, false, false]], pid);
  },

  redeem(o: { caller: PublicKey; modelId: number; nodeAuthority: PublicKey; tab: PublicKey; sessionKey: PublicKey; mint: PublicKey; holderTokens?: PublicKey; cumulative: bigint; usageHash: Uint8Array }, pid = programId()) {
    const model = pda.model(o.modelId, pid);
    const node = pda.node(model, o.nodeAuthority, pid);
    const data = new Writer().bytes(IX.redeem, 8).u64(o.cumulative).bytes(o.usageHash, 32).done();
    return ix(data, [
      [o.caller, true, true], [pda.config(pid), false, true], [model, false, false], [node, false, true], [o.tab, false, true], [pda.slip(o.tab, node, o.sessionKey, pid), false, true],
      [o.mint, false, false], [pda.ata(o.tab, o.mint), false, true], [o.nodeAuthority, false, false], [pda.ata(o.nodeAuthority, o.mint), false, true],
      optional(o.holderTokens, pid), [SYSVAR_INSTRUCTIONS_PUBKEY, false, false], [TOKEN_PROGRAM, false, false], [ATA_PROGRAM, false, false], [SystemProgram.programId, false, false],
    ], pid);
  },

  requestClose(payer: PublicKey, tab: PublicKey, pid = programId()) {
    return ix(new Writer().bytes(IX.request_close, 8).done(), [[payer, true, false], [pda.config(pid), false, false], [tab, false, true]], pid);
  },

  closeTab(payer: PublicKey, tab: PublicKey, mint: PublicKey, pid = programId()) {
    return ix(new Writer().bytes(IX.close_tab, 8).done(), [
      [payer, true, true], [tab, false, true], [mint, false, false], [pda.ata(tab, mint), false, true], [pda.ata(payer, mint), false, true],
      [TOKEN_PROGRAM, false, false], [ATA_PROGRAM, false, false], [SystemProgram.programId, false, false],
    ], pid);
  },

  closeSlip(closer: PublicKey, modelId: number, nodeAuthority: PublicKey, tab: PublicKey, sessionKey: PublicKey, pid = programId()) {
    const node = pda.node(pda.model(modelId, pid), nodeAuthority, pid);
    return ix(new Writer().bytes(IX.close_slip, 8).done(), [[closer, true, true], [node, false, false], [pda.slip(tab, node, sessionKey, pid), false, true], [tab, false, false], [nodeAuthority, false, true]], pid);
  },
};
