// How GLM-5.2 cuts a text into tokens, small enough for a page: its 154,820 pieces in the order it learned them, and nothing else. The published
// file is 20 MB, most of it the list of merges. That list follows from the order: of two neighbors, the pair that makes the earliest piece goes first.
// GLM-5.4 and GLM-4.7-Flash come with the very same file. node/devtools/glm-words.ts packs it; node/test/words.test.ts holds it to the published library's cuts.

/** GLM's own pattern for what may become a token together: a word with the space before it, up to three digits, a run of signs. */
const CUT = /'(?:[sStTmMdDſ]|[rRvV][eE]|[lL]{2})|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}{1,3}| ?[^\p{White_Space}\p{L}\p{N}]+[\r\n]*|\p{White_Space}*[\r\n]+|\p{White_Space}+(?!\P{White_Space})|\p{White_Space}+/gu;

/** A piece no longer than this is worked out by looking at every pair again; past it a run of signs would take forever. */
const LONG = 512;

export class Words {
  /** Bytes as letters, one for one, to where the piece stands in the list. */
  private at = new Map<string, number>();
  private seen = new Map<string, number[]>();
  private utf = new TextEncoder();

  /** The packed list: for every piece a byte for how long it is (255 and two more for the long ones) and its bytes. */
  constructor(packed: Uint8Array) {
    let i = 0;
    for (let id = 0; i < packed.length; id++) {
      let n = packed[i++];
      if (n === 255) { n = packed[i] * 256 + packed[i + 1]; i += 2; }
      let s = '';
      for (const end = i + n; i < end; i++) s += String.fromCharCode(packed[i]);
      this.at.set(s, id);
    }
  }

  get size() { return this.at.size; }

  private piece(s: string): number[] {
    const whole = this.at.get(s); if (whole !== undefined) return [whole];
    const hit = this.seen.get(s); if (hit) return hit;
    const out = s.length > LONG ? this.run(s) : this.merge(s);
    if (this.seen.size < 60_000 && s.length < 64) this.seen.set(s, out);
    return out;
  }

  private merge(s: string): number[] {
    const parts = [...s];
    while (parts.length > 1) {
      let first = Infinity, k = -1;
      for (let i = 0; i + 1 < parts.length; i++) { const r = this.at.get(parts[i] + parts[i + 1]); if (r !== undefined && r < first) { first = r; k = i; } }
      if (k < 0) break;
      parts.splice(k, 2, parts[k] + parts[k + 1]);
    }
    return parts.map((p) => this.at.get(p)!);
  }

  /** The same cuts for a very long piece, with the pairs kept in a heap instead of looked at again each time. */
  private run(s: string): number[] {
    const n = s.length, next = new Int32Array(n), prev = new Int32Array(n), len = new Int32Array(n).fill(1), heap: [number, number, number][] = [];
    for (let i = 0; i < n; i++) { next[i] = i + 1 < n ? i + 1 : -1; prev[i] = i - 1; }
    const less = (a: [number, number, number], b: [number, number, number]) => a[0] - b[0] || a[1] - b[1];
    const push = (x: [number, number, number]) => { let i = heap.push(x) - 1; while (i) { const p = (i - 1) >> 1; if (less(heap[p], x) <= 0) break; heap[i] = heap[p]; i = p; } heap[i] = x; };
    const pop = () => { const top = heap[0], x = heap.pop()!; if (heap.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && less(heap[c + 1], heap[c]) < 0) c++; if (less(x, heap[c]) <= 0) break; heap[i] = heap[c]; i = c; } heap[i] = x; } return top; };
    const pair = (i: number) => { const j = next[i]; if (j < 0) return; const both = len[i] + len[j], r = both > 1024 ? undefined : this.at.get(s.slice(i, i + both)); if (r !== undefined) push([r, i, both]); };
    for (let i = 0; i < n; i++) pair(i);
    while (heap.length) {
      const [, i, both] = pop(), j = next[i];
      if (!len[i] || j < 0 || len[i] + len[j] !== both) continue; // one of the two has been taken since
      len[i] = both; len[j] = 0; next[i] = next[j]; if (next[j] >= 0) prev[next[j]] = i;
      pair(i); if (prev[i] >= 0) pair(prev[i]);
    }
    const out: number[] = [];
    for (let i = 0; i >= 0; i = next[i]) out.push(this.at.get(s.slice(i, i + len[i]))!);
    return out;
  }

  private bytes(t: string) { let s = ''; for (const b of this.utf.encode(t)) s += String.fromCharCode(b); return s; }

  /** The tokens of a text somebody typed, as places in the list. */
  cut(text: string): number[] { const out: number[] = []; for (const [m] of text.matchAll(CUT)) for (const id of this.piece(this.bytes(m))) out.push(id); return out; }

  count(text: string): number { let n = 0; for (const [m] of text.matchAll(CUT)) n += this.piece(this.bytes(m)).length; return n; }

  /** The text again, one string a token. A letter that takes several tokens goes to the last of them, and the ones before it are empty. */
  shown(text: string): string[] {
    const out: string[] = [];
    for (const [m] of text.matchAll(CUT)) {
      const d = new TextDecoder('utf-8', { ignoreBOM: true }), ids = this.piece(this.bytes(m)), raw = this.utf.encode(m); let from = 0;
      ids.forEach((id, k) => { const n = this.long(id); out.push(d.decode(raw.subarray(from, from + n), { stream: k + 1 < ids.length })); from += n; });
    }
    return out;
  }

  private sizes?: Uint16Array;
  private long(id: number) { if (!this.sizes) { this.sizes = new Uint16Array(this.at.size); for (const [s, i] of this.at) this.sizes[i] = s.length; } return this.sizes[id]; }
}
