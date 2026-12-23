// Every expert of a model that is too big for this machine: read when a word calls it, kept while there is room, read
// again when it is called later. Slow, and the same bits as holding them all, because an expert's answer depends only on
// its own weights. Each layer has its own room, or a pass through the layers would push out exactly what the next needs.
import { Arena, type QBatch, type QMatrix } from './arena.ts';
import { expertBytes, placeOf, runExpert, subBatch, type Expert, type ExpertCall, type ExpertJob, type MoeConfig } from './moe.ts';
import { pool } from './source.ts';

const PER_ARENA = 256;
type Slot = { a: Arena; e: Expert; used: number };

export class OnDemandExperts {
  /** Experts read so far, and how many calls they answered. */
  read = 0;
  calls = 0;
  private slots = new Map<number, Slot>();
  private spare: Slot[] = [];
  private made = 0;
  private a: Arena | null = null;
  private clock = 0;
  readonly perLayer: number;

  /** `room`: how many experts stay in memory at most, shared evenly by the layers. `packed`: one seat, packed the way a
   *  holder packs it. `reads`: how many of those are asked for at once. */
  constructor(readonly c: MoeConfig, room: number, private readonly packed: (seat: number) => Promise<Uint8Array>, readonly reads = 10) {
    this.perLayer = Math.max(1, Math.floor(room / c.layers));
  }

  private slot(): Slot {
    const again = this.spare.pop();
    if (again) return again;
    if (this.made++ % PER_ARENA === 0) this.a = new Arena({ scratchInBytes: 4 << 20, scratchOutBytes: 4 << 20 });
    const a = this.a!, { hidden: n, inter: m } = this.c;
    const [gate, up, down] = [[m, n], [m, n], [n, m]].map(([rows, cols]): QMatrix => ({ ptr: a.alloc(rows * cols), rows, cols, scale: new Float64Array(rows) }));
    return { a, e: { seat: -1, gate, up, down }, used: 0 };
  }

  private fill(s: Slot, seat: number, from: Uint8Array) {
    const bytes = new Uint8Array(from); // a copy of its own: what a file gives is a Buffer, whose slices still point into it
    let at = 0;
    for (const m of [s.e.gate, s.e.up, s.e.down]) {
      const n = m.rows * m.cols;
      s.a.i8(m.ptr, n).set(new Int8Array(bytes.buffer, bytes.byteOffset + at, n));
      m.scale.set(new Float64Array(bytes.slice(at + n, at + n + m.rows * 8).buffer));
      at += n + m.rows * 8;
    }
    s.e.seat = seat;
  }

  /** The layer's experts used longest ago make way, until one more fits. */
  private makeRoom(layer: number) {
    const here = [...this.slots].filter(([seat]) => placeOf(this.c, seat).layer === layer).sort((x, y) => x[1].used - y[1].used);
    for (const [seat, s] of here.slice(0, Math.max(0, here.length - this.perLayer + 1))) { this.slots.delete(seat); this.spare.push(s); }
  }

  call: ExpertCall = async (layer: number, x: QBatch, jobs: ExpertJob[]) => {
    const bySeat = new Map<number, number[]>(), out: Float32Array[] = new Array(jobs.length), n = this.c.hidden;
    jobs.forEach((j, i) => bySeat.set(j.seat, [...(bySeat.get(j.seat) ?? []), i]));
    this.calls += jobs.length;
    const run = (s: Slot) => {
      const idx = bySeat.get(s.e.seat)!, y = runExpert(s.a, this.c, s.e, subBatch(x, idx.map((i) => jobs[i].tok)));
      idx.forEach((i, k) => { out[i] = y.slice(k * n, (k + 1) * n); });
      s.used = ++this.clock;
    };
    const [held, missing] = [[...bySeat.keys()].filter((s) => this.slots.has(s)), [...bySeat.keys()].filter((s) => !this.slots.has(s))];
    for (const seat of held) run(this.slots.get(seat)!);
    await pool(missing, this.reads, async (seat) => {
      const bytes = await this.packed(seat);
      this.read++;
      let s = this.slots.get(seat); // another call may have brought it in meanwhile
      if (!s) {
        this.makeRoom(layer);
        s = this.slot();
        this.fill(s, seat, bytes);
        this.slots.set(seat, s);
      }
      run(s);
    });
    return out;
  };

  get held() {
    return this.slots.size;
  }

  /** Memory this can take once full. */
  get bytes() {
    return this.perLayer * this.c.layers * expertBytes(this.c);
  }
}
