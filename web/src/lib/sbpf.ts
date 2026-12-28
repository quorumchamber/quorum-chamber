// Solana's virtual machine, as much of it as our referee needs: it runs the very file a validator runs (SBPF v3, the only kind
// the main network still takes), one instruction at a time, and counts what the validator charges. Written after the
// interpreter in github.com/anza-xyz/sbpf; node/test/dispute.test.ts holds it to a validator's own numbers.
import { sha256 } from './sha256.ts';

export type Program = { data: Uint8Array; entry: number; op: Uint8Array; dst: Uint8Array; src: Uint8Array; off: Int16Array; imm: Int32Array };
export type Ran = { /** What the program returned: 0 when it was content. */ code: number; /** Compute units, as the chain counts them. */ units: number };

const CALL = 0x85, WIDE = 0x18;
/** Where the chain puts things, by the top half of an address. */
const DATA = 0, CODE = 1, STACK = 2, HEAP = 3, INPUT = 4;
const FRAME = 4_096, STACK_BYTES = 64 * FRAME, HEAP_BYTES = 32 * 1_024;
/** What one transaction may use. */
const MOST = 1_400_000;
/** What the runtime does for a program goes by number: murmur3 of its name. */
const ASKS: Record<number, 'sha256' | 'memcpy' | 'memset' | 'clock'> = { 0x11f49d86: 'sha256', 0x717cc4a3: 'memcpy', 0x3770fb22: 'memset', 0xd56b5fe9: 'clock' };

/** Reads a program file: its constants, then its code. Nothing in it is left for a loader to fill in. */
export function load(file: Uint8Array): Program {
  const v = new DataView(file.buffer, file.byteOffset, file.length), n = (at: number) => Number(v.getBigUint64(at, true));
  if (v.getUint32(0) !== 0x7f454c46 || v.getUint32(48, true) !== 3) throw new Error('not an SBPF v3 program');
  const parts = Array.from({ length: v.getUint16(56, true) }, (_, i) => { const h = 64 + i * 56; return { type: v.getUint32(h, true), top: n(h + 16) / 2 ** 32, at: n(h + 8), size: n(h + 32) }; }).filter((p) => p.type === 1);
  const code = parts.find((p) => p.top === CODE), data = parts.find((p) => p.top === DATA);
  if (!code) throw new Error('a program laid out another way');
  const count = code.size / 8, p: Program = { data: data ? file.slice(data.at, data.at + data.size) : new Uint8Array(0), entry: (n(24) - CODE * 2 ** 32) / 8, op: new Uint8Array(count), dst: new Uint8Array(count), src: new Uint8Array(count), off: new Int16Array(count), imm: new Int32Array(count) };
  for (let i = 0, a = code.at; i < count; i++, a += 8) {
    p.op[i] = file[a];
    p.dst[i] = file[a + 1] & 15;
    p.src[i] = file[a + 1] >> 4;
    p.off[i] = v.getInt16(a + 2, true);
    p.imm[i] = v.getInt32(a + 4, true);
  }
  return p;
}

const u64 = (n: bigint) => BigInt.asUintN(64, n), i64 = (n: bigint) => BigInt.asIntN(64, n), u32 = (n: bigint) => BigInt.asUintN(32, n), i32 = (n: bigint) => BigInt.asIntN(32, n);

/** One instruction of a transaction: `input` is the accounts and data as the runtime lays them out, and is written to in place. `slot` is what the chain's clock says. */
export function run(p: Program, input: Uint8Array, slot = 0, most = MOST): Ran {
  const at = [p.data, null, new Uint8Array(STACK_BYTES), new Uint8Array(HEAP_BYTES), input], views = at.map((b) => b && new DataView(b.buffer, b.byteOffset, b.length));
  const r = new BigUint64Array(11), frames: { back: number; kept: bigint[] }[] = [], { op, dst, src, off, imm } = p;
  r[1] = BigInt(INPUT) << 32n;
  r[10] = (BigInt(STACK) << 32n) + BigInt(FRAME);
  let pc = p.entry, units = 0;
  const no = (what: string): never => { throw new Error(`${what} at instruction ${pc}`); };
  const place = (a: bigint, n: number, write: boolean): [DataView, number] => {
    const region = Number(a >> 32n), o = Number(a & 0xffffffffn), v = views[region];
    if (!v || region > INPUT || o + n > v.byteLength || (write && region === DATA)) return no('a wrong address');
    return [v, o];
  };
  const bytes = (a: bigint, n: bigint, write = false) => { const [v, o] = place(a, Number(n), write); return new Uint8Array(v.buffer, v.byteOffset + o, Number(n)); };
  const get = (a: bigint, n: number): bigint => {
    const [v, o] = place(u64(a), n, false);
    return n === 8 ? v.getBigUint64(o, true) : BigInt(n === 4 ? v.getUint32(o, true) : n === 2 ? v.getUint16(o, true) : v.getUint8(o));
  };
  const put = (a: bigint, n: number, x: bigint) => {
    const [v, o] = place(u64(a), n, true);
    if (n === 8) v.setBigUint64(o, u64(x), true); else if (n === 4) v.setUint32(o, Number(u32(x)), true); else if (n === 2) v.setUint16(o, Number(x & 0xffffn), true); else v.setUint8(o, Number(x & 0xffn));
  };
  /** What the runtime does for a program, and what it charges for that. */
  const ask = (number: number): bigint => {
    const what = ASKS[number >>> 0];
    if (what === 'sha256') {
      const parts = Array.from({ length: Number(r[2]) }, (_, i) => bytes(get(r[1] + BigInt(i * 16), 8), get(r[1] + BigInt(i * 16 + 8), 8)));
      units += 85 + parts.reduce((all, b) => all + Math.max(10, b.length >> 1), 0);
      bytes(r[3], 32n, true).set(sha256(...parts));
    } else if (what === 'memcpy') {
      units += Math.max(10, Math.floor(Number(r[3]) / 250));
      bytes(r[1], r[3], true).set(bytes(r[2], r[3]));
    } else if (what === 'memset') {
      units += Math.max(10, Math.floor(Number(r[3]) / 250));
      bytes(r[1], r[3], true).fill(Number(r[2] & 0xffn));
    } else if (what === 'clock') {
      units += 140;
      bytes(r[1], 40n, true).fill(0); put(r[1], 8, BigInt(slot));
    } else return no('something this machine cannot do');
    return 0n;
  };

  for (;;) {
    if (++units > most) return no('out of compute units');
    if (pc < 0 || pc >= op.length) return no('off the end of the program');
    const o = op[pc], d = dst[pc], k = (o & 8) !== 0, kind = o & 7, i = BigInt(imm[pc]), b = k ? r[src[pc]] : u64(i);
    const a = r[d], there = BigInt(off[pc]);
    let next = pc + 1;
    if (o === WIDE) {
      // A number of 64 bits is written over two instructions, low half first.
      r[d] = u32(i) | (u32(BigInt(imm[pc + 1])) << 32n);
      next++;
    } else if (kind === 7) {
      switch (o & 0xf0) {
        case 0x00: r[d] = a + b; break;
        case 0x10: r[d] = a - b; break;
        case 0x20: r[d] = a * b; break;
        case 0x30: if (!b) return no('a division by zero'); r[d] = a / b; break;
        case 0x40: r[d] = a | b; break;
        case 0x50: r[d] = a & b; break;
        case 0x60: r[d] = a << (b & 63n); break;
        case 0x70: r[d] = a >> (b & 63n); break;
        case 0x80: if (k) return no('an unknown instruction'); r[d] = -a; break;
        case 0x90: if (!b) return no('a division by zero'); r[d] = a % b; break;
        case 0xa0: r[d] = a ^ b; break;
        case 0xb0: r[d] = b; break;
        case 0xc0: r[d] = u64(i64(a) >> (b & 63n)); break;
        default: return no('an unknown instruction');
      }
    } else if (kind === 4) {
      const x = u32(a), y = u32(b);
      switch (o & 0xf0) {
        // The sign comes along from sums, differences and products; everything else stays 32 bits.
        case 0x00: r[d] = u64(i32(x + y)); break;
        case 0x10: r[d] = u64(i32(x - y)); break;
        case 0x20: r[d] = u64(i32(x * y)); break;
        case 0x30: if (!y) return no('a division by zero'); r[d] = x / y; break;
        case 0x40: r[d] = x | y; break;
        case 0x50: r[d] = x & y; break;
        case 0x60: r[d] = u32(x << (y & 31n)); break;
        case 0x70: r[d] = x >> (y & 31n); break;
        case 0x80: if (k) return no('an unknown instruction'); r[d] = u32(-x); break;
        case 0x90: if (!y) return no('a division by zero'); r[d] = x % y; break;
        case 0xa0: r[d] = x ^ y; break;
        case 0xb0: r[d] = y; break;
        case 0xc0: r[d] = u32(i32(a) >> (y & 31n)); break;
        default: return no('an unknown instruction');
      }
    } else if (kind === 1 || kind === 2 || kind === 3) {
      const size = o === 0x61 || o === 0x62 || o === 0x63 ? 4 : o === 0x69 || o === 0x6a || o === 0x6b ? 2 : o === 0x71 || o === 0x72 || o === 0x73 ? 1 : o === 0x79 || o === 0x7a || o === 0x7b ? 8 : no('an unknown instruction');
      if (kind === 1) r[d] = get(r[src[pc]] + there, size);
      else put(a + there, size, kind === 2 ? u64(i) : r[src[pc]]);
    } else if (o === CALL || o === 0x8d) {
      if (o === CALL && src[pc] === 0) r[0] = ask(imm[pc]);
      else {
        if (frames.length === 63) return no('too many calls deep');
        frames.push({ back: pc + 1, kept: [r[6], r[7], r[8], r[9], r[10]] });
        r[10] += BigInt(FRAME);
        next = o === CALL ? pc + 1 + imm[pc] : Number((a - (BigInt(CODE) << 32n)) / 8n);
      }
    } else if (o === 0x95) {
      const f = frames.pop();
      if (!f) return { code: Number(r[0]), units };
      f.kept.forEach((x, j) => { r[6 + j] = x; });
      next = f.back;
    } else if (kind === 5 || kind === 6) {
      // The same comparisons over all 64 bits, or over the low 32.
      const wide = kind === 5, go = o & 0xf0, x = wide ? a : u32(a), y = wide ? b : u32(b), sx = wide ? i64(a) : i32(a), sy = wide ? i64(b) : i32(b);
      const yes = go === 0x00 && wide ? true : go === 0x10 ? x === y : go === 0x20 ? x > y : go === 0x30 ? x >= y : go === 0x40 ? (x & y) !== 0n : go === 0x50 ? x !== y : go === 0x60 ? sx > sy : go === 0x70 ? sx >= sy
        : go === 0xa0 ? x < y : go === 0xb0 ? x <= y : go === 0xc0 ? sx < sy : go === 0xd0 ? sx <= sy : no('an unknown instruction');
      if (yes) next += off[pc];
    } else return no('an unknown instruction');
    pc = next;
  }
}

/** An account as the runtime hands it to a program. */
export type Held = { key: Uint8Array; owner: Uint8Array; data: Uint8Array; signer?: boolean; writable?: boolean };
/** Lays out accounts and instruction data the way the runtime does, and says where each account's data starts. */
export function layOut(accounts: Held[], data: Uint8Array, program: Uint8Array): { input: Uint8Array; at: number[] } {
  const size = 8 + accounts.reduce((all, a) => all + 88 + Math.ceil((a.data.length + 10_240) / 8) * 8 + 8, 0) + 8 + data.length + 32;
  const input = new Uint8Array(size), v = new DataView(input.buffer), at: number[] = [];
  v.setBigUint64(0, BigInt(accounts.length), true);
  let o = 8;
  for (const a of accounts) {
    input[o] = 0xff;
    input[o + 1] = a.signer ? 1 : 0;
    input[o + 2] = a.writable ? 1 : 0;
    input.set(a.key, o + 8);
    input.set(a.owner, o + 40);
    v.setBigUint64(o + 72, 1_000_000_000n, true);
    v.setBigUint64(o + 80, BigInt(a.data.length), true);
    input.set(a.data, o + 88);
    at.push(o + 88);
    o += 88 + Math.ceil((a.data.length + 10_240) / 8) * 8 + 8;
  }
  v.setBigUint64(o, BigInt(data.length), true);
  input.set(data, o + 8);
  input.set(program, o + 8 + data.length);
  return { input, at };
}
