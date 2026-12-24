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

/** Inputs for four calls side by side: one row of four for each of the numbers, then one for eight times each block's sum. */
export function sideBySide(xs: Squeezed[], from: number, cols: number): Float32Array {
  const blocks = cols / BLOCK, out = new Float32Array((cols + blocks) * 4);
  for (let k = 0; k < 4 && from + k < xs.length; k++) {
    const { q } = xs[from + k];
    for (let b = 0, i = 0; b < blocks; b++) {
      let sum = 0;
      for (const end = i + BLOCK; i < end; i++) { out[i * 4 + k] = q[i]; sum += q[i]; }
      out[(cols + b) * 4 + k] = 8 * sum;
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

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let row = id.x;
  if (row >= job.rows) { return; }
  let cols = job.blocks * 64u;
  let x = id.y * (cols + job.blocks);
  var at = job.w + row * job.blocks * 8u;
  var low = vec4u();
  var rough = vec4i();
  for (var b = 0u; b < job.blocks; b++) {
    var sum = -xs[x + cols + b];
    for (var g = 0u; g < 2u; g++) {
      for (var k = 0u; k < 4u; k++) {
        let w = seat[at] ^ 0x88888888u;
        at++;
        let near = vec4f((vec4u(w) >> vec4u(0u, 8u, 16u, 24u)) & vec4u(15u));
        let far = vec4f((vec4u(w) >> vec4u(4u, 12u, 20u, 28u)) & vec4u(15u));
        let c = x + b * 64u + g * 32u + k * 4u;
        sum += xs[c] * near.x + xs[c + 1u] * near.y + xs[c + 2u] * near.z + xs[c + 3u] * near.w;
        sum += xs[c + 16u] * far.x + xs[c + 17u] * far.y + xs[c + 18u] * far.z + xs[c + 19u] * far.w;
      }
    }
    let n = row * job.blocks + b;
    let scale = (seat[job.s + (n >> 1u)] >> ((n & 1u) * 16u)) & 0xffffu;
    let part = vec4i(sum);
    low += vec4u(part) * scale;
    rough += ((part >> vec4u(5u)) * i32(scale >> 1u)) >> vec4u(7u);
  }
  let o = job.out + (id.y * job.rows + row) * 2u;
  sums[o] = vec4i(low);
  sums[o + 1u] = rough;
}`;

export class Card {
  private readonly pipe: GPUComputePipeline;
  private readonly xs: GPUBuffer;
  private readonly sums: GPUBuffer;
  private readonly back: GPUBuffer;
  private readonly jobs: GPUBuffer[];

  private constructor(readonly gpu: GPUDevice, readonly name: string, readonly calls: number) {
    this.pipe = gpu.createComputePipeline({ layout: 'auto', compute: { module: gpu.createShaderModule({ code: shader }), entryPoint: 'main' } });
    const make = (size: number, usage: number) => gpu.createBuffer({ size, usage }), out = Math.ceil(calls / 4) * HIDDEN * 32;
    this.xs = make(Math.ceil(calls / 4) * (HIDDEN + HIDDEN / BLOCK) * 16, STORAGE | COPY_DST);
    this.sums = make(out, STORAGE | COPY_SRC);
    this.back = make(out, MAP_READ | COPY_DST);
    this.jobs = [0, 1].map(() => make(32, UNIFORM | COPY_DST));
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
  async totals(seat: OnCard, ms: Placed[], xs: Squeezed[]): Promise<Float64Array[]> {
    const { cols } = ms[0], blocks = cols / BLOCK, fours = Math.ceil(xs.length / 4), { queue } = this.gpu;
    for (let f = 0; f < fours; f++) queue.writeBuffer(this.xs, f * (cols + blocks) * 16, sideBySide(xs, f * 4, cols) as Float32Array<ArrayBuffer>);
    const enc = this.gpu.createCommandEncoder(), pass = enc.beginComputePass();
    pass.setPipeline(this.pipe);
    let out = 0;
    ms.forEach((m, i) => {
      queue.writeBuffer(this.jobs[i], 0, new Uint32Array([m.rows, blocks, m.w, m.s, out]));
      out += fours * m.rows * 2;
      pass.setBindGroup(0, this.gpu.createBindGroup({ layout: this.pipe.getBindGroupLayout(0), entries: [seat.buf, this.xs, this.sums, this.jobs[i]].map((buffer, binding) => ({ binding, resource: { buffer } })) }));
      pass.dispatchWorkgroups(Math.ceil(m.rows / 64), fours);
    });
    pass.end();
    enc.copyBufferToBuffer(this.sums, 0, this.back, 0, out * 16);
    queue.submit([enc.finish()]);
    await this.back.mapAsync(MAP_READ, 0, out * 16);
    const got = this.back.getMappedRange(0, out * 16), lows = new Uint32Array(got), roughs = new Int32Array(got);
    let base = 0;
    const res = ms.map(({ rows }) => {
      const total = new Float64Array(xs.length * rows);
      for (let k = 0; k < xs.length; k++) for (let r = 0, o = base + (k >> 2) * rows * 8 + (k & 3); r < rows; r++, o += 8) total[k * rows + r] = whole(lows[o], roughs[o + 4]);
      base += fours * rows * 8;
      return total;
    });
    this.back.unmap();
    return res;
  }

  /** Some calls to one seat at once: 6,144 numbers in and 6,144 out for each. */
  async answer(seat: OnCard, inputs: ArrayLike<number>[]): Promise<Float32Array[]> {
    const xs = inputs.map(squeeze), [g, u] = await this.totals(seat, [seat.gate, seat.up], xs), n = seat.gate.rows;
    const mids = xs.map(({ scale }, k) => {
      const mid = new Float64Array(n);
      for (let i = 0; i < n; i++) mid[i] = silu(g[k * n + i] * seat.gate.unit[i] * scale) * (u[k * n + i] * seat.up.unit[i] * scale);
      return squeeze(mid);
    });
    const [d] = await this.totals(seat, [seat.down], mids), rows = seat.down.rows;
    return mids.map(({ scale }, k) => {
      const out = new Float32Array(rows);
      for (let r = 0; r < rows; r++) out[r] = d[k * rows + r] * seat.down.unit[r] * scale;
      return out;
    });
  }
}
