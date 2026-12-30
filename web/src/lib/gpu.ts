// A GLM-5.2 seat on a graphics card, giving the bytes a processor gives.
//
// Graphics cards are known for not agreeing with each other: they add fractions in whatever order their cores finish. A
// seat has no fractions to add. Each row of a matrix is a sum of whole numbers, so any order gives the same total, and
// the few steps that aren't whole numbers stay on the processor. A total runs to 43 bits and a shader's integers have 32,
// so each row comes back as two numbers: the total modulo 2^32, and a rough one 2^13 times smaller that says which
// multiple of 2^32 to put back. The rough one is never off by more than 2^29, so the total is exact.
import { silu } from './exp.ts';
import { HIDDEN, INTER, squeeze } from './trial.ts';

const BLOCK = 64;
// What a buffer is for, as the WebGPU spec numbers it. TypeScript's own types leave these out.
const MAP_READ = 1, COPY_SRC = 4, COPY_DST = 8, UNIFORM = 64, STORAGE = 128;
const matrixBytes = (rows: number, cols: number) => (rows * cols) / 2 + (rows * cols * 2) / BLOCK + rows * 4;

type Squeezed = { q: Int16Array; scale: number };
export type Shape = { rows: number; cols: number };
/** Where a matrix starts in its seat's bytes, in 32-bit words, with the size each row is scaled to. */
type Placed = Shape & { w: number; s: number; unit: Float32Array };
export type OnCard = { buf: GPUBuffer; gate: Placed; up: Placed; down: Placed };

/** The two numbers a shader returns for a row, back into one exact total. */
export const whole = (low: number, rough: number) => low + Math.round((rough * 8192 - low) / 4294967296) * 4294967296;

/** How many calls one thread of the card works through together. Each word of a seat is read once for all of them. */
export const LANES = 16;

/** Inputs for sixteen calls side by side: a row of sixteen for each of the numbers, then one for eight times each block's sum. */
export function sideBySide(xs: Squeezed[], from: number, cols: number): Float32Array {
  const blocks = cols / BLOCK, out = new Float32Array((cols + blocks) * LANES);
  for (let k = 0; k < LANES && from + k < xs.length; k++) {
    const { q } = xs[from + k];
    for (let b = 0, i = 0; b < blocks; b++) {
      let sum = 0;
      for (const end = i + BLOCK; i < end; i++) { out[i * LANES + k] = q[i]; sum += q[i]; }
      out[(cols + b) * LANES + k] = 8 * sum;
    }
  }
  return out;
}

// Inside a block the sum is held as an f32, which graphics cards are quickest at. Every partial sum there is a whole number
// under 2^21, and an f32 holds those exactly up to 2^24, so nothing is rounded and the order still can't matter.
const shader = /* wgsl */`
struct Job { rows: u32, blocks: u32, w: u32, s: u32, out: u32 }
@group(0) @binding(0) var<storage, read> seat: array<u32>;
@group(0) @binding(1) var<storage, read> xs: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> sums: array<vec4i>;
@group(0) @binding(3) var<uniform> job: Job;

// One thread is one row for sixteen calls, four to a vec4: a word of the seat is unpacked once and used sixteen times.
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let row = id.x;
  if (row >= job.rows) { return; }
  let cols = job.blocks * 64u;
  let x = id.y * (cols + job.blocks) * 4u;
  var at = job.w + row * job.blocks * 8u;
  var low: array<vec4u, 4>;
  var rough: array<vec4i, 4>;
  for (var b = 0u; b < job.blocks; b++) {
    let t = x + (cols + b) * 4u;
    var sum = array<vec4f, 4>(-xs[t], -xs[t + 1u], -xs[t + 2u], -xs[t + 3u]);
    for (var g = 0u; g < 2u; g++) {
      for (var k = 0u; k < 4u; k++) {
        let w = seat[at] ^ 0x88888888u;
        at++;
        let near = vec4f((vec4u(w) >> vec4u(0u, 8u, 16u, 24u)) & vec4u(15u));
        let far = vec4f((vec4u(w) >> vec4u(4u, 12u, 20u, 28u)) & vec4u(15u));
        let c = x + (b * 64u + g * 32u + k * 4u) * 4u;
        for (var j = 0u; j < 4u; j++) {
          let a = c + j;
          sum[j] += xs[a] * near.x + xs[a + 4u] * near.y + xs[a + 8u] * near.z + xs[a + 12u] * near.w;
          sum[j] += xs[a + 64u] * far.x + xs[a + 68u] * far.y + xs[a + 72u] * far.z + xs[a + 76u] * far.w;
        }
      }
    }
    let n = row * job.blocks + b;
    let scale = (seat[job.s + (n >> 1u)] >> ((n & 1u) * 16u)) & 0xffffu;
    for (var j = 0u; j < 4u; j++) {
      let part = vec4i(sum[j]);
      low[j] += vec4u(part) * scale;
      rough[j] += ((part >> vec4u(5u)) * i32(scale >> 1u)) >> vec4u(7u);
    }
  }
  let o = job.out + (id.y * job.rows + row) * 8u;
  for (var j = 0u; j < 4u; j++) {
    sums[o + j * 2u] = vec4i(low[j]);
    sums[o + j * 2u + 1u] = rough[j];
  }
}`;

/** Buffers for one batch in flight. */
type Slot = { xs: GPUBuffer; sums: GPUBuffer; back: GPUBuffer; jobs: GPUBuffer[] };

export class Card {
  private readonly pipe: GPUComputePipeline;
  // Two batches in flight: while the card works on one, the processor does the other's share, so neither waits on the other.
  private readonly slots: Slot[];

  private constructor(readonly gpu: GPUDevice, readonly name: string, readonly calls: number) {
    this.pipe = gpu.createComputePipeline({ layout: 'auto', compute: { module: gpu.createShaderModule({ code: shader }), entryPoint: 'main' } });
    const make = (size: number, usage: number) => gpu.createBuffer({ size, usage }), groups = Math.ceil(Math.ceil(calls / 2) / LANES), out = groups * HIDDEN * 8 * LANES;
    this.slots = [0, 1].map(() => ({
      xs: make(groups * (HIDDEN + HIDDEN / BLOCK) * 4 * LANES, STORAGE | COPY_DST),
      sums: make(out, STORAGE | COPY_SRC),
      back: make(out, MAP_READ | COPY_DST),
      jobs: [0, 1].map(() => make(32, UNIFORM | COPY_DST)),
    }));
  }

  /** The machine's graphics card, or null where a browser has none to offer. `soft` takes one written in software too. */
  static async open(calls = 64, soft = false): Promise<Card | null> {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter || (adapter.info.isFallbackAdapter && !soft)) return null;
    const { vendor, architecture, description } = adapter.info;
    return new Card(await adapter.requestDevice(), description || [vendor, architecture].filter(Boolean).join(' '), calls);
  }

  hold(blob: Uint8Array, shape = { hidden: HIDDEN, inter: INTER }): OnCard {
    const buf = this.gpu.createBuffer({ size: blob.length, usage: STORAGE | COPY_DST });
    this.gpu.queue.writeBuffer(buf, 0, blob as Uint8Array<ArrayBuffer>);
    let at = 0;
    const put = (rows: number, cols: number): Placed => {
      const nw = (rows * cols) / 2, ns = (rows * cols * 2) / BLOCK, w = at, unit = new Float32Array(rows);
      new Uint8Array(unit.buffer).set(blob.subarray(at + nw + ns, at + matrixBytes(rows, cols)));
      at += matrixBytes(rows, cols);
      return { rows, cols, unit, w: w / 4, s: (w + nw) / 4 };
    };
    return { buf, gate: put(shape.inter, shape.hidden), up: put(shape.inter, shape.hidden), down: put(shape.hidden, shape.inter) };
  }

  /** Exact row sums of some matrices of one width, each for every input. */
  async totals(seat: OnCard, ms: Placed[], xs: Squeezed[], slot: Slot): Promise<Float64Array[]> {
    const { cols } = ms[0], blocks = cols / BLOCK, groups = Math.ceil(xs.length / LANES), { queue } = this.gpu;
    for (let f = 0; f < groups; f++) queue.writeBuffer(slot.xs, f * (cols + blocks) * 4 * LANES, sideBySide(xs, f * LANES, cols) as Float32Array<ArrayBuffer>);
    const enc = this.gpu.createCommandEncoder(), pass = enc.beginComputePass();
    pass.setPipeline(this.pipe);
    let out = 0;
    ms.forEach((m, i) => {
      queue.writeBuffer(slot.jobs[i], 0, new Uint32Array([m.rows, blocks, m.w, m.s, out]));
      out += groups * m.rows * 8;
      pass.setBindGroup(0, this.gpu.createBindGroup({ layout: this.pipe.getBindGroupLayout(0), entries: [seat.buf, slot.xs, slot.sums, slot.jobs[i]].map((buffer, binding) => ({ binding, resource: { buffer } })) }));
      pass.dispatchWorkgroups(Math.ceil(m.rows / 64), groups);
    });
    pass.end();
    enc.copyBufferToBuffer(slot.sums, 0, slot.back, 0, out * 16);
    queue.submit([enc.finish()]);
    await slot.back.mapAsync(MAP_READ, 0, out * 16);
    const got = slot.back.getMappedRange(0, out * 16), lows = new Uint32Array(got), roughs = new Int32Array(got);
    let base = 0;
    const res = ms.map(({ rows }) => {
      const total = new Float64Array(xs.length * rows);
      for (let k = 0; k < xs.length; k++) for (let r = 0, o = base + (k >> 4) * rows * 32 + ((k >> 2) & 3) * 8 + (k & 3); r < rows; r++, o += 32) total[k * rows + r] = whole(lows[o], roughs[o + 4]);
      base += groups * rows * 32;
      return total;
    });
    slot.back.unmap();
    return res;
  }

  /** Some calls to one seat at once: 6,144 numbers in and 6,144 out for each. A big batch goes as two halves that overlap. */
  async answer(seat: OnCard, inputs: ArrayLike<number>[]): Promise<Float32Array[]> {
    if (inputs.length < 2 * LANES) return this.half(seat, inputs, this.slots[0]);
    const cut = Math.ceil(inputs.length / 2 / LANES) * LANES;
    const [a, b] = await Promise.all([this.half(seat, inputs.slice(0, cut), this.slots[0]), this.half(seat, inputs.slice(cut), this.slots[1])]);
    return a.concat(b);
  }

  private async half(seat: OnCard, inputs: ArrayLike<number>[], slot: Slot): Promise<Float32Array[]> {
    const xs = inputs.map(squeeze), [g, u] = await this.totals(seat, [seat.gate, seat.up], xs, slot), n = seat.gate.rows;
    const mids = xs.map(({ scale }, k) => {
      const mid = new Float64Array(n);
      for (let i = 0; i < n; i++) mid[i] = silu(g[k * n + i] * seat.gate.unit[i] * scale) * (u[k * n + i] * seat.up.unit[i] * scale);
      return squeeze(mid);
    });
    const [d] = await this.totals(seat, [seat.down], mids, slot), rows = seat.down.rows;
    return mids.map(({ scale }, k) => {
      const out = new Float32Array(rows);
      for (let r = 0; r < rows; r++) out[r] = d[k * rows + r] * seat.down.unit[r] * scale;
      return out;
    });
  }
}
