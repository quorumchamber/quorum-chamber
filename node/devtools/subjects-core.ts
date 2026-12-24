// From "which seats did each token call" to "what is each seat called for". A seat has a subject when that subject's texts call
// it for at least a fifth of their words, twice as often as the other subjects do on average, and every one of its texts agrees.
export type Raw = { model: string; revision: string; layers: number; experts: number; topK: number; loss: number; texts: { topic: string; tokens: string[]; experts: string }[] };
export type Text = { topic: string; words: number; calls: Uint32Array };

export const LEAST = 0.2, LIFT = 2, EACH = 1.5;

/** How often each text called each seat. The mark that starts a text is not a word, so it is left out. */
export function count(raw: Pick<Raw, 'layers' | 'experts' | 'topK' | 'texts'>): Text[] {
  const { layers, experts, topK } = raw;
  return raw.texts.map((t) => {
    const called = Buffer.from(t.experts, 'base64'), calls = new Uint32Array(layers * experts);
    if (called.length !== t.tokens.length * layers * topK) throw new Error(`${t.topic}: ${called.length} calls for ${t.tokens.length} tokens`);
    for (let i = layers * topK; i < called.length; i++) calls[(Math.floor(i / topK) % layers) * experts + called[i]]++;
    return { topic: t.topic, words: t.tokens.length - 1, calls };
  });
}

export type Subjects = { names: string[]; words: number[]; /** [seat][subject], the part of the subject's words that called it */ rate: number[][]; /** the subject each seat is called for, or -1 */ favorite: number[] };

export function subjects(texts: Text[]): Subjects {
  const names = [...new Set(texts.map((t) => t.topic))], groups = names.map((n) => texts.filter((t) => t.topic === n));
  const words = groups.map((g) => g.reduce((a, t) => a + t.words, 0)), seats = texts[0].calls.length;
  const rate: number[][] = [], favorite: number[] = [];
  for (let s = 0; s < seats; s++) {
    const r = groups.map((g, i) => g.reduce((a, t) => a + t.calls[s], 0) / words[i]), sum = r.reduce((a, b) => a + b, 0);
    let best = -1, most = 0;
    r.forEach((v, i) => {
      const rest = (sum - v) / (names.length - 1), lift = v / Math.max(rest, 1e-9);
      if (v >= LEAST && lift >= LIFT && lift > most && groups[i].every((t) => t.calls[s] / t.words >= EACH * rest)) { best = i; most = lift; }
    });
    rate.push(r);
    favorite.push(best);
  }
  return { names, words, rate, favorite };
}
