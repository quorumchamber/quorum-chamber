// Which experts stay in memory when there is room for only some. A model calls its layers in turn, so the expert used longest
// ago is the very one about to be asked again, and a small memory that throws it out keeps nothing at all. Here an expert is
// worth one for every time it was called, a fifth less for each time its layer was asked without it, and the least worth goes
//. Nothing here belongs to Node: the site carries this file as it is.
const KEEP = 0.8;

export class Keeper {
  private readonly worth: Float64Array;
  private readonly last: Int32Array;
  /** How often each layer has been asked. An expert only ages when its own layer is. */
  private readonly turns: Int32Array;

  constructor(layers: number, private readonly per: number) {
    this.worth = new Float64Array(layers * per);
    this.last = new Int32Array(layers * per);
    this.turns = new Int32Array(layers);
  }

  /** One token asks these seats, all of one layer. */
  called(seats: readonly number[]) {
    if (!seats.length) return;
    const now = ++this.turns[Math.floor(seats[0] / this.per)];
    for (const s of seats) { this.worth[s] = this.worth[s] * KEEP ** (now - this.last[s]) + 1; this.last[s] = now; }
  }

  /** The `n` of these worth least, for a seat of `layer` that needs room. Of two worth the same, the one whose layer comes round later. */
  least(of: Iterable<number>, n: number, layer: number): number[] {
    const { worth, last, turns, per } = this, layers = turns.length, go: { seat: number; worth: number; wait: number }[] = [];
    if (n <= 0) return [];
    for (const seat of of) {
      const l = Math.floor(seat / per), w = worth[seat] * KEEP ** (turns[l] - last[seat]), wait = (l - layer - 1 + layers) % layers, end = go[n - 1];
      if (end && (w > end.worth || (w === end.worth && wait <= end.wait))) continue;
      let i = Math.min(go.length, n - 1);
      for (; i > 0 && (w < go[i - 1].worth || (w === go[i - 1].worth && wait > go[i - 1].wait)); i--) go[i] = go[i - 1];
      go[i] = { seat, worth: w, wait };
    }
    return go.map((c) => c.seat);
  }
}
