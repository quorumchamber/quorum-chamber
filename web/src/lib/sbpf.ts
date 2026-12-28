// Solana's virtual machine, as much of it as our bench program needs: it runs the very file a validator runs (SBPF v2),
// one instruction at a time, and counts what the validator charges. node/test/sbpf.test.ts holds it to a validator's own numbers.
import { sha256 } from './sha256.ts';

export type Program = { image: Uint8Array; text: number; entry: number; op: Uint8Array; dst: Uint8Array; src: Uint8Array; off: Int16Array; imm: BigInt64Array; calls: Map<number, string | number> };
export type Ran = { /** What the program returned: 0 when it was content. */ code: number; /** Compute units, as the chain counts them. */ units: number };

const RELATIVE = 8, CALL = 0x85, RODATA = 1n << 32n;
/** Where the chain puts things, by the top half of an address. */
const PROGRAM = 1, STACK = 2, HEAP = 3, INPUT = 4;
const STACK_BYTES = 64 * 4_096, HEAP_BYTES = 32 * 1_024;
/** What one transaction may use. */
const MOST = 1_400_000;

/** Reads a program file and does what the loader does: finds the code, and points its addresses and calls at what they mean. */
export function load(file: Uint8Array): Program {
  const v = new DataView(file.buffer, file.byteOffset, file.length), n = (at: number) => Number(v.getBigUint64(at, true));
  if (v.getUint32(0) !== 0x7f454c46 || v.getUint32(48, true) !== 2) throw new Error('not an SBPF v2 program');
  const table = n(40), sections = Array.from({ length: v.getUint16(60, true) }, (_, i) => {
    const h = table + i * v.getUint16(58, true);
    return { type: v.getUint32(h + 4, true), flags: n(h + 8), addr: n(h + 16), at: n(h + 24), size: n(h + 32) };
  });
  const text = sections.find((s) => s.type === 1 && s.flags & 4), rel = sections.find((s) => s.type === 9), sym = sections.find((s) => s.type === 11);
  if (!text || sections.some((s) => s.type === 1 && s.addr !== s.at)) throw new Error('a program laid out another way');
  const strings = sections.find((s) => s.type === 3), image = file.slice(), iv = new DataView(image.buffer), count = text.size / 8, calls = new Map<number, string | number>();
  const named = (i: number) => { let a = strings!.at + v.getUint32(sym!.at + i * 24, true), s = ''; while (file[a]) s += String.fromCharCode(file[a++]); return s; };
  for (let r = rel?.at ?? 0; rel && r < rel.at + rel.size; r += 16) {
    const where = n(r), info = v.getBigUint64(r + 8, true);
    if (Number(info & 0xffffffffn) === RELATIVE) {
      // An address written over two instructions, low half first.
      let to = BigInt(iv.getUint32(where + 4, true)) | (BigInt(iv.getUint32(where + 12, true)) << 32n);
      if (to < RODATA) to += RODATA;
      iv.setUint32(where + 4, Number(to & 0xffffffffn), true);
      iv.setUint32(where + 12, Number(to >> 32n), true);
    } else calls.set((where - text.at) / 8, named(Number(info >> 32n)));
  }
  const p: Program = { image, text: text.at, entry: (n(24) - text.at) / 8, op: new Uint8Array(count), dst: new Uint8Array(count), src: new Uint8Array(count), off: new Int16Array(count), imm: new BigInt64Array(count), calls };
  for (let i = 0, a = text.at; i < count; i++, a += 8) {
    p.op[i] = image[a];
    p.dst[i] = image[a + 1] & 15;
    p.src[i] = image[a + 1] >> 4;
    p.off[i] = iv.getInt16(a + 2, true);
    p.imm[i] = BigInt(iv.getInt32(a + 4, true));
    if (p.op[i] === CALL && !calls.has(i)) calls.set(i, i + 1 + iv.getInt32(a + 4, true));
  }
  return p;
}

const u64 = (n: bigint) => BigInt.asUintN(64, n), i64 = (n: bigint) => BigInt.asIntN(64, n), u32 = (n: bigint) => BigInt.asUintN(32, n), i32 = (n: bigint) => BigInt.asIntN(32, n);

/** One instruction of a transaction: `input` is the accounts and data as the runtime lays them out, and is written to in place. `slot` is what the chain's clock says. */
export function run(p: Program, input: Uint8Array, slot = 0, most = MOST): Ran {
  const at = [null, p.image, new Uint8Array(STACK_BYTES), new Uint8Array(HEAP_BYTES), input], views = at.map((b) => b && new DataView(b.buffer, b.byteOffset, b.length));
  const r = new BigUint64Array(11), frames: { back: number; kept: bigint[] }[] = [], { op, dst, src, off, imm, calls } = p;
  r[1] = BigInt(INPUT) << 32n;
  r[10] = (BigInt(STACK) << 32n) + BigInt(STACK_BYTES);
  let pc = p.entry, units = 0;
  const no = (what: string): never => { throw new Error(`${what} at instruction ${pc}`); };
  const place = (a: bigint, n: number, write: boolean): [DataView, number] => {
    const region = Number(a >> 32n), o = Number(a & 0xffffffffn), v = views[region];
    if (!v || region > INPUT || region < PROGRAM || o + n > v.byteLength || (write && region === PROGRAM)) return no('a wrong address');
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
  const ask = (name: string): bigint => {
    if (name === 'sol_sha256') {
      const parts = Array.from({ length: Number(r[2]) }, (_, i) => bytes(get(r[1] + BigInt(i * 16), 8), get(r[1] + BigInt(i * 16 + 8), 8)));
      units += 85 + parts.reduce((all, b) => all + Math.max(10, b.length >> 1), 0);
      bytes(r[3], 32n, true).set(sha256(...parts));
    } else if (name === 'sol_memcpy_') {
      units += Math.max(10, Math.floor(Number(r[3]) / 250));
      bytes(r[1], r[3], true).set(bytes(r[2], r[3]));
    } else if (name === 'sol_memset_') {
      units += Math.max(10, Math.floor(Number(r[3]) / 250));
      bytes(r[1], r[3], true).fill(Number(r[2] & 0xffn));
    } else if (name === 'sol_get_clock_sysvar') {
      units += 140;
      bytes(r[1], 40n, true).fill(0); put(r[1], 8, BigInt(slot));
    } else return no(`${name}, which this machine doesn't have,`);
    return 0n;
  };

  for (;;) {
    if (++units > most) return no('out of compute units');
    if (pc < 0 || pc >= op.length) return no('off the end of the program');
    const o = op[pc], d = dst[pc], k = (o & 8) !== 0, kind = o & 7, i = imm[pc], b = k ? r[src[pc]] : u64(i);
    const a = r[d];
    let next = pc + 1;
    if (kind === 7) {
      switch (o & 0xf0) {
        case 0x00: r[d] = a + b; break;
        case 0x10: r[d] = k ? a - b : b - a; break;
        case 0x20: put(a + BigInt(off[pc]), 1, b); break;
        case 0x30: put(a + BigInt(off[pc]), 2, b); break;
        case 0x40: r[d] = a | b; break;
        case 0x50: r[d] = a & b; break;
        case 0x60: r[d] = a << (b & 63n); break;
        case 0x70: r[d] = a >> (b & 63n); break;
        case 0x80: put(a + BigInt(off[pc]), 4, b); break;
        case 0x90: put(a + BigInt(off[pc]), 8, b); break;
        case 0xa0: r[d] = a ^ b; break;
        case 0xb0: r[d] = b; break;
        case 0xc0: r[d] = u64(i64(a) >> (b & 63n)); break;
        case 0xf0: if (k) return no('an unknown instruction'); r[d] = a | (u32(b) << 32n); break;
        default: return no('an unknown instruction');
      }
    } else if (kind === 4) {
      const x = u32(a), y = u32(b), from = () => r[src[pc]] + BigInt(off[pc]);
      switch (o & 0xf0) {
        case 0x00: r[d] = u32(x + y); break;
        case 0x10: r[d] = u32(k ? x - y : y - x); break;
        case 0x20: if (!k) return no('an unknown instruction'); r[d] = get(from(), 1); break;
        case 0x30: if (!k) return no('an unknown instruction'); r[d] = get(from(), 2); break;
        case 0x40: r[d] = x | y; break;
        case 0x50: r[d] = x & y; break;
        case 0x60: r[d] = u32(x << (y & 31n)); break;
        case 0x70: r[d] = x >> (y & 31n); break;
        case 0x80: if (!k) return no('an unknown instruction'); r[d] = get(from(), 4); break;
        case 0x90: if (!k) return no('an unknown instruction'); r[d] = get(from(), 8); break;
        case 0xa0: r[d] = x ^ y; break;
        // From a register the sign comes along; a number written in the instruction stays 32 bits.
        case 0xb0: r[d] = k ? u64(i32(b)) : y; break;
        case 0xc0: r[d] = u32(i32(a) >> (y & 31n)); break;
        default: return no('an unknown instruction');
      }
    } else if (kind === 6) {
      const wide = (o & 0x10) !== 0, x = wide ? a : u32(a), y = wide && k ? b : u32(b), sx = wide ? i64(a) : i32(a), sy = wide ? i64(b) : i32(b), fit = wide ? u64 : u32;
      switch (o & 0xe0) {
        case 0x20: r[d] = (a * y) >> 64n; break;
        case 0x40: if (!y) return no('a division by zero'); r[d] = x / y; break;
        case 0x60: if (!y) return no('a division by zero'); r[d] = x % y; break;
        case 0x80: r[d] = fit(x * (wide ? b : y)); break;
        case 0xa0: r[d] = u64((i64(a) * i64(b)) >> 64n); break;
        case 0xc0: if (!sy) return no('a division by zero'); r[d] = fit(sx / sy); break;
        case 0xe0: if (!sy) return no('a division by zero'); r[d] = fit(sx % sy); break;
        default: return no('an unknown instruction');
      }
    } else if (kind === 5) {
      const go = o & 0xf0;
      if (go === 0x80) {
        const to = k ? Number((r[src[pc]] - RODATA - BigInt(p.text)) / 8n) : calls.get(pc)!;
        if (typeof to === 'string') r[0] = ask(to);
        else {
          if (frames.length === 63) return no('too many calls deep');
          frames.push({ back: pc + 1, kept: [r[6], r[7], r[8], r[9], r[10]] });
          next = to;
        }
      } else if (go === 0x90) {
        const f = frames.pop();
        if (!f) return { code: Number(r[0]), units };
        f.kept.forEach((x, j) => { r[6 + j] = x; });
        next = f.back;
      } else {
        const sa = i64(a), sb = i64(b);
        const yes = go === 0x00 ? true : go === 0x10 ? a === b : go === 0x20 ? a > b : go === 0x30 ? a >= b : go === 0x40 ? (a & b) !== 0n : go === 0x50 ? a !== b : go === 0x60 ? sa > sb : go === 0x70 ? sa >= sb
          : go === 0xa0 ? a < b : go === 0xb0 ? a <= b : go === 0xc0 ? sa < sb : go === 0xd0 ? sa <= sb : no('an unknown instruction');
        if (yes) next += off[pc];
      }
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
