// Byte-level BPE, read from a Hugging Face tokenizer.json: the GPT-NeoX family OLMoE uses, GLM-5.2's and Qwen3's. No dependencies.

type TokenizerJson = {
  added_tokens: { id: number; content: string; special: boolean }[];
  normalizer?: { type: string } | null;
  pre_tokenizer?: { type: string; pretokenizers?: { type: string; pattern?: { Regex?: string } }[] } | null;
  model: { type: string; vocab: Record<string, number>; merges: (string | [string, string])[]; ignore_merges?: boolean };
};

const PRETOKEN = /'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu;
/** Models that bring their own way of cutting text into words, by the pattern in their file. JavaScript's \s is not the file's. */
/** GLM-5.2 reads numbers three digits at a time, Qwen3 one. */
const CUTS = new Map(['{1,3}', ''].map((digits) => [
  String.raw`(?i:'s|'t|'re|'ve|'m|'ll|'d)|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}${digits}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+`,
  new RegExp(String.raw`'(?:[sStTmMdD\u017f]|[rRvV][eE]|[lL]{2})|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}${digits}| ?[^\p{White_Space}\p{L}\p{N}]+[\r\n]*|\p{White_Space}*[\r\n]+|\p{White_Space}+(?!\P{White_Space})|\p{White_Space}+`, 'gu'),
]));
/** Ling-3.0 writes the one-digit cut another way. Greedy or not, both cut every text in the same places. */
CUTS.set(String.raw`'(?i:[sdmt]|ll|ve|re)|[^\r\n\p{L}\p{N}]?+\p{L}+|\p{N}| ?[^\s\p{L}\p{N}]++[\r\n]*|\s*[\r\n]|\s+(?!\S)|\s+`, [...CUTS.values()][1]);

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
  private cut = PRETOKEN;
  /** Some models look a whole word up before merging it from its letters, and the two can differ. */
  private wordFirst: boolean;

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
    this.wordFirst = j.model.ignore_merges === true;
    const own = j.pre_tokenizer?.pretokenizers?.find((p) => p.type === 'Split')?.pattern?.Regex;
    if (own !== undefined) {
      const cut = CUTS.get(own);
      if (!cut) throw new Error(`this model cuts words by a pattern not known here: ${own}`);
      this.cut = cut;
    }
  }

  get size() {
    return this.inv.length;
  }

  /** Tokens that are marks of the model's own. The runs of spaces some of them keep in the same list are text. */
  get marks(): number[] {
    return this.added.filter((t) => t.content.trim()).map((t) => t.id);
  }

  private bpe(word: string): number[] {
    const hit = this.cache.get(word);
    if (hit) return hit;
    const known = this.wordFirst ? this.vocab.get(word) : undefined;
    if (known !== undefined) return [known];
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
    for (const m of text.matchAll(this.cut)) {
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

  /** Text somebody typed: words that look like the model's own marks stay words. */
  encodeText(text: string): number[] {
    const out: number[] = [];
    this.plain(this.nfc ? text.normalize('NFC') : text, out);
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
