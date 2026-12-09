// Byte-level BPE, read from a Hugging Face tokenizer.json (the GPT-NeoX family OLMoE uses). No dependencies.

type TokenizerJson = {
  added_tokens: { id: number; content: string; special: boolean }[];
  normalizer?: { type: string } | null;
  model: { type: string; vocab: Record<string, number>; merges: (string | [string, string])[] };
};

const PRETOKEN = /'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu;

function byteMaps() {
  const bs: number[] = [];
  for (let b = 33; b <= 126; b++) bs.push(b);
  for (let b = 161; b <= 172; b++) bs.push(b);
  for (let b = 174; b <= 255; b++) bs.push(b);
  const cs = [...bs];
  let n = 0;
  for (let b = 0; b < 256; b++) {
    if (!bs.includes(b)) {
      bs.push(b);
      cs.push(256 + n++);
    }
  }
  const enc = new Array<string>(256);
  const dec = new Map<string, number>();
  bs.forEach((b, i) => {
    enc[b] = String.fromCharCode(cs[i]);
    dec.set(enc[b], b);
  });
  return { enc, dec };
}

export class Tokenizer {
  private vocab: Map<string, number>;
  private inv: string[];
  private ranks = new Map<string, number>();
  private added: { content: string; id: number }[];
  private addedRe: RegExp | null;
  private enc: string[];
  private dec: Map<string, number>;
  private cache = new Map<string, number[]>();
  private nfc: boolean;

  constructor(j: TokenizerJson) {
    if (j.model.type !== 'BPE') throw new Error(`unsupported tokenizer model ${j.model.type}`);
    this.vocab = new Map(Object.entries(j.model.vocab));
    this.inv = [];
    for (const [k, v] of this.vocab) this.inv[v] = k;
    j.model.merges.forEach((m, i) => this.ranks.set(Array.isArray(m) ? `${m[0]} ${m[1]}` : m, i));
    this.added = j.added_tokens.map((t) => ({ content: t.content, id: t.id })).sort((a, b) => b.content.length - a.content.length);
    for (const t of j.added_tokens) this.inv[t.id] = t.content;
    this.addedRe = this.added.length ? new RegExp(this.added.map((t) => t.content.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g') : null;
    ({ enc: this.enc, dec: this.dec } = byteMaps());
    this.nfc = j.normalizer?.type === 'NFC';
  }

  get size() {
    return this.inv.length;
  }

  private bpe(word: string): number[] {
    const hit = this.cache.get(word);
    if (hit) return hit;
    let parts = [...word];
    while (parts.length > 1) {
      let best = -1;
      let rank = Infinity;
      for (let i = 0; i < parts.length - 1; i++) {
        const r = this.ranks.get(`${parts[i]} ${parts[i + 1]}`);
        if (r !== undefined && r < rank) {
          rank = r;
          best = i;
        }
      }
      if (best < 0) break;
      const a = parts[best], b = parts[best + 1];
      const next: string[] = [];
      for (let i = 0; i < parts.length; i++) {
        if (i < parts.length - 1 && parts[i] === a && parts[i + 1] === b) {
          next.push(a + b);
          i++;
        } else next.push(parts[i]);
      }
      parts = next;
    }
    const ids = parts.map((p) => {
      const id = this.vocab.get(p);
      if (id === undefined) throw new Error(`no token for ${JSON.stringify(p)}`);
      return id;
    });
    if (this.cache.size < 50_000) this.cache.set(word, ids);
    return ids;
  }

  private plain(text: string, out: number[]) {
    for (const m of text.matchAll(PRETOKEN)) {
      const bytes = Buffer.from(m[0], 'utf8');
      let mapped = '';
      for (const b of bytes) mapped += this.enc[b];
      out.push(...this.bpe(mapped));
    }
  }

  encode(text: string): number[] {
    const t = this.nfc ? text.normalize('NFC') : text;
    const out: number[] = [];
    if (!this.addedRe) {
      this.plain(t, out);
      return out;
    }
    let last = 0;
    for (const m of t.matchAll(this.addedRe)) {
      if (m.index! > last) this.plain(t.slice(last, m.index), out);
      out.push(this.added.find((a) => a.content === m[0])!.id);
      last = m.index! + m[0].length;
    }
    if (last < t.length) this.plain(t.slice(last), out);
    return out;
  }

  /** Bytes of one token, for streaming decode. */
  bytesOf(id: number): Uint8Array {
    const s = this.inv[id] ?? '';
    if (this.added.some((a) => a.id === id)) return Buffer.from(s, 'utf8');
    const out: number[] = [];
    for (const ch of s) {
      const b = this.dec.get(ch);
      if (b === undefined) out.push(...Buffer.from(ch, 'utf8'));
      else out.push(b);
    }
    return Uint8Array.from(out);
  }

  decode(ids: number[]): string {
    return Buffer.concat(ids.map((i) => this.bytesOf(i))).toString('utf8');
  }

  /** A decoder that turns tokens into text as they arrive, holding back split UTF-8 characters. */
  stream() {
    const d = new TextDecoder('utf-8');
    return (id: number) => d.decode(this.bytesOf(id), { stream: true });
  }
}
