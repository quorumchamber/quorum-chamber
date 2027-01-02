// Answers that fill in a form. An app says which fields it wants, as a JSON schema, and what comes back is JSON with those
// fields, whatever the model would rather have written. The form is followed byte by byte: at every place it is known
// which bytes may come next, and only tokens made of those are drawn from. Where one thing alone can come next, a field's
// name, a quote, a comma, the model isn't asked. Those tokens are given to it, all of them in one trip through the layers.

/** What an app may leave to the model, and what the answer has to look like around it. */
type Part =
  | { k: 'text'; bytes: Uint8Array }
  /** A string from behind its first quote to its last one. */
  | { k: 'words'; most: number }
  | { k: 'number'; whole: boolean }
  | { k: 'row'; of: Part[] }
  | { k: 'either'; of: Part[] }
  /** `had`: how many are written already. `gap`: what stands between two of them and before the end. */
  | { k: 'list'; item: Part; least: number; most: number; had: number; open: string; gap: string; close: string; none: string }
  /** Any JSON at all, this many levels deep. */
  | { k: 'any'; deep: number };

/** A place in the form: how far the part on top is written, and what comes after it. Null: the form is full. */
type Place = { top: Part; at: number; then: Place } | null;

export class BadForm extends Error {}

const utf8 = new TextEncoder(), text = (s: string): Part => ({ k: 'text', bytes: utf8.encode(s) });
const ANY_LETTERS = Infinity, DIGITS = 15, DEEP = 6, MOST_PARTS = 400, MOST_LEAST = 100;
const words = (most = ANY_LETTERS): Part => ({ k: 'row', of: [text('"'), { k: 'words', most }] });
/** There are no spaces between things: each would be a token more to put through every layer. */
const listOf = (item: Part, least: number, most: number): Part => ({ k: 'list', item, least, most, had: 0, none: '[]', open: '[', gap: ',', close: ']' });

type Schema = Record<string, unknown>;
const isObject = (v: unknown): v is Schema => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Said about a field, and shown to the model or of no consequence. Everything else in a schema has to be kept to, or the form is turned down. */
const SAID = new Set(['title', 'description', 'default', 'examples', '$schema', '$id', '$defs', 'definitions', 'additionalProperties', 'required', 'strict']);
const KEPT: Record<string, string[]> = { object: ['properties'], array: ['items', 'minItems', 'maxItems'], string: ['maxLength'], number: [], integer: [], boolean: [], null: [] };

/** A JSON schema as a form. Throws `BadForm` in words an app's maker can use. */
export function formOf(schema: unknown): Part {
  let parts = 0;
  const root = isObject(schema) ? schema : {};
  const count = (v: unknown, name: string, or: number) => {
    if (v === undefined) return or;
    if (!Number.isInteger(v) || (v as number) < 0) throw new BadForm(`${name} has to be a whole number`);
    return v as number;
  };
  const read = (s: unknown, where: string, inside: string[]): Part => {
    if (++parts > MOST_PARTS) throw new BadForm(`the form has more than ${MOST_PARTS} parts`);
    if (s === true || (isObject(s) && !Object.keys(s).some((k) => !SAID.has(k)))) return { k: 'any', deep: DEEP };
    if (!isObject(s)) throw new BadForm(`${where} is not a schema`);
    if (typeof s.$ref === 'string') {
      if (inside.includes(s.$ref)) throw new BadForm(`${s.$ref} contains itself, which this floor doesn't do`);
      const to = s.$ref === '#' ? null : s.$ref.match(/^#\/(\$defs|definitions)\/([^/]+)$/), found = to && (root[to[1]] as Schema | undefined)?.[to[2]];
      if (!found) throw new BadForm(`${where}: there is no ${s.$ref}`);
      return read(found, where, [...inside, s.$ref]);
    }
    if ('const' in s) return text(JSON.stringify(s.const, null, 0));
    if (Array.isArray(s.enum)) {
      if (!s.enum.length) throw new BadForm(`${where}: enum has nothing to choose from`);
      return { k: 'either', of: s.enum.map((v) => { parts++; return text(JSON.stringify(v)); }) };
    }
    const some = s.anyOf ?? s.oneOf;
    if (Array.isArray(some)) return { k: 'either', of: some.map((o, i) => read(o, `${where}, choice ${i + 1}`, inside)) };
    if (Array.isArray(s.type)) {
      const all = s.type.flatMap((t) => KEPT[String(t)] ?? []), only = (type: unknown) => Object.fromEntries(Object.entries(s).filter(([k]) => !all.includes(k) || KEPT[String(type)]?.includes(k)));
      return { k: 'either', of: s.type.map((type) => read({ ...only(type), type }, where, inside)) };
    }
    const type = s.type ?? (s.properties ? 'object' : s.items ? 'array' : undefined), mine = KEPT[String(type)];
    if (!mine) throw new BadForm(`${where}: type ${JSON.stringify(type)} is not one this floor knows`);
    const not = Object.keys(s).find((k) => k !== 'type' && !SAID.has(k) && !mine.includes(k));
    if (not) throw new BadForm(`${where}: ${not} is not something this floor can promise to keep`);
    if (type === 'boolean') return { k: 'either', of: [text('true'), text('false')] };
    if (type === 'null') return text('null');
    if (type === 'string') return words(count(s.maxLength, `${where}: maxLength`, ANY_LETTERS));
    if (type === 'number' || type === 'integer') return { k: 'number', whole: type === 'integer' };
    if (type === 'array') {
      const least = count(s.minItems, `${where}: minItems`, 0), most = count(s.maxItems, `${where}: maxItems`, Infinity);
      if (most < least) throw new BadForm(`${where}: maxItems is less than minItems`);
      if (least > MOST_LEAST) throw new BadForm(`${where}: minItems is over ${MOST_LEAST}`);
      return listOf(read(s.items ?? true, `${where}, its items`, inside), least, most);
    }
    if (isObject(s.additionalProperties)) throw new BadForm(`${where}: this floor writes only fields that are named in properties`);
    const fields = Object.entries((s.properties as Schema | undefined) ?? {});
    if (!fields.length) return { k: 'any', deep: DEEP };
    return { k: 'row', of: [...fields.flatMap(([name, v], i) => [text(`${i ? ',' : '{'}${JSON.stringify(name)}:`), read(v, `"${name}"`, inside)]), text('}')] };
  };
  return read(schema, 'the schema', []);
}

/** Any object: what `json_object` asks for. */
export const anyObject = (): Part => objectOf(DEEP);
const objectOf = (deep: number): Part =>
  ({ k: 'list', item: { k: 'row', of: [words(), text(':'), { k: 'any', deep: deep - 1 }] }, least: 0, most: Infinity, had: 0, none: '{}', open: '{', gap: ',', close: '}' });
const anything = (deep: number): Part[] =>
  [words(), { k: 'number', whole: false }, text('true'), text('false'), text('null'), ...(deep > 0 ? [listOf({ k: 'any', deep: deep - 1 }, 0, Infinity), objectOf(deep)] : [])];

/** The form in the words a model is asked with: `[{"item": text, "price": number or null}]`. */
export function sketch(schema: unknown): string {
  const root = isObject(schema) ? schema : {};
  const draw = (s: unknown, deep = 0): string => {
    if (!isObject(s) || deep > 12) return 'anything';
    const more = typeof s.description === 'string' && s.description.trim() ? ` (${s.description.trim()})` : '';
    const bare = (): string => {
      if (typeof s.$ref === 'string') return draw((root[s.$ref.split('/')[1]] as Schema | undefined)?.[s.$ref.split('/')[2]], deep + 1);
      if ('const' in s) return JSON.stringify(s.const);
      if (Array.isArray(s.enum)) return s.enum.map((v) => JSON.stringify(v)).join(' or ');
      const some = s.anyOf ?? s.oneOf;
      if (Array.isArray(some)) return some.map((o) => draw(o, deep + 1)).join(' or ');
      if (Array.isArray(s.type)) return s.type.map((type) => draw({ ...s, type, description: undefined }, deep + 1)).join(' or ');
      if (s.type === 'array' || s.items) return `[${draw(s.items, deep + 1)}, ...]`;
      if (s.type === 'object' || s.properties) return `{${Object.entries((s.properties as Schema | undefined) ?? {}).map(([name, v]) => `${JSON.stringify(name)}: ${draw(v, deep + 1)}`).join(', ')}}`;
      return { string: 'text', integer: 'whole number', number: 'number', boolean: 'true or false', null: 'null' }[String(s.type)] ?? 'anything';
    };
    return bare() + more;
  };
  return draw(schema);
}

/** Every way the form can go on from here, each with something to write on top. */
function open(p: Place, out: Place[] = []): Place[] {
  if (!p) { out.push(null); return out; }
  const { top, at, then } = p, on = (some: Part[]): Place => some.reduceRight<Place>((rest, top) => ({ top, at: 0, then: rest }), then);
  if (top.k === 'text') return at < top.bytes.length ? (out.push(p), out) : open(then, out);
  if (top.k === 'row') return open(on(top.of), out);
  if (top.k === 'either') { for (const o of top.of) open(on([o]), out); return out; }
  if (top.k === 'any') { for (const o of anything(top.deep)) open(on([o]), out); return out; }
  if (top.k === 'list') {
    if (top.had >= top.least) open(on([text(top.had ? top.close : top.none)]), out);
    if (top.had < top.most) open(on([text(top.had ? top.gap : top.open), top.item, { ...top, had: top.had + 1 }]), out);
    return out;
  }
  out.push(p);
  return out;
}

/**
 * Inside a string: how many letters it has, times 16, plus what has to come next. 0 a letter, 1 the rest of an escape, 2 to 5
 * the last hex digits of one, 6 to 8 the last bytes of a letter, 9 to 12 the second byte of one where not every byte will do.
 */
const LETTER = 0, ESCAPE = 1, HEX = 2, REST = 6, SECOND: [number, number, number][] = [[0xa0, 0xbf, 1], [0x80, 0x9f, 1], [0x90, 0xbf, 2], [0x80, 0x8f, 2]];
const FIRST = new Map([[0xe0, 9], [0xed, 10], [0xf0, 11], [0xf4, 12]]);
function letter(at: number, b: number, most: number): number | 'end' | null {
  const said = at >> 4, next = at & 15, now = (what: number) => said * 16 + what, one = (said + 1) * 16;
  if (next === LETTER) {
    if (b === 0x22) return 'end';
    if (b < 0x20 || said >= most) return null;
    if (b === 0x5c) return now(ESCAPE);
    if (b < 0x80) return one;
    if (FIRST.has(b)) return now(FIRST.get(b)!);
    return b >= 0xc2 && b <= 0xdf ? now(REST) : b >= 0xe1 && b <= 0xef ? now(REST + 1) : b >= 0xf1 && b <= 0xf3 ? now(REST + 2) : null;
  }
  if (next === ESCAPE) return b === 0x75 ? now(HEX) : '"\\/bfnrt'.includes(String.fromCharCode(b)) ? one : null;
  if (next < REST) return /[0-9a-fA-F]/.test(String.fromCharCode(b)) ? (next === HEX + 3 ? one : now(next + 1)) : null;
  if (next < 9) return b >= 0x80 && b <= 0xbf ? (next === REST ? one : now(next - 1)) : null;
  const [low, high, left] = SECOND[next - 9];
  return b >= low && b <= high ? now(REST + left - 1) : null;
}

/** Inside a number: its digits so far, times 8, plus where it stands. */
const START = 0, MINUS = 1, ZERO = 2, WHOLE = 3, DOT = 4, PART = 5;
const canEnd = (at: number) => [ZERO, WHOLE, PART].includes(at & 7);
function digit(at: number, b: number, whole: boolean): number | null {
  const here = at & 7, had = at >> 3, d = b >= 0x30 && b <= 0x39;
  if (b === 0x2d) return here === START ? MINUS : null;
  if (b === 0x2e) return !whole && (here === ZERO || here === WHOLE) && had < DIGITS ? had * 8 + DOT : null;
  if (!d || had >= DIGITS || here === ZERO) return null;
  return (had + 1) * 8 + (here === DOT || here === PART ? PART : here === WHOLE ? WHOLE : b === 0x30 ? ZERO : WHOLE);
}

/** Where the form stands after one more byte. Nothing when it may not come here. */
function step(places: readonly Place[], b: number): Place[] {
  const out: Place[] = [];
  for (const p of places) {
    if (!p) continue;
    const { top, at, then } = p;
    if (top.k === 'text') { if (top.bytes[at] === b) open({ top, at: at + 1, then }, out); }
    else if (top.k === 'words') {
      const next = letter(at, b, top.most);
      if (next === 'end') open(then, out); else if (next !== null) out.push({ top, at: next, then });
    } else if (top.k === 'number') {
      const next = digit(at, b, top.whole);
      if (next === null) continue;
      out.push({ top, at: next, then });
      if (canEnd(next)) open(then, out);
    }
  }
  return out;
}

const walk = (places: Place[], bytes: Uint8Array) => { for (let i = 0; i < bytes.length && places.length; i++) places = step(places, bytes[i]); return places; };

/** The shortest thing that can stand for a part, and for the rest of one that is half written. */
const kept = new WeakMap<Part, string>();
function least(p: Part): string {
  let s = kept.get(p);
  if (s === undefined) {
    const short = (all: string[]) => all.reduce((a, b) => (b.length < a.length ? b : a));
    s = p.k === 'text' ? new TextDecoder().decode(p.bytes) : p.k === 'words' ? '"' : p.k === 'number' ? '0' : p.k === 'any' ? 'null' : p.k === 'row' ? p.of.map(least).join('') : p.k === 'either' ? short(p.of.map(least))
      : p.had >= p.least ? (p.had ? p.close : p.none) : (p.had ? p.gap : p.open) + least(p.item) + least({ ...p, had: p.had + 1 });
    kept.set(p, s);
  }
  return s;
}
function ending(p: Place): Uint8Array {
  const out: number[] = [];
  for (let first = true; p; p = p.then, first = false) {
    const { top, at } = p;
    if (first && top.k === 'text') { out.push(...top.bytes.subarray(at)); continue; }
    if (first && top.k === 'number' && canEnd(at)) continue;
    // A letter that is half there is finished with the lowest bytes that make one.
    if (first && top.k === 'words') for (let a = at; a & 15;) { const b = (a & 15) === ESCAPE ? 0x6e : (a & 15) < REST ? 0x30 : (a & 15) < 9 ? 0x80 : SECOND[(a & 15) - 9][0]; out.push(b); a = letter(a, b, Infinity) as number; }
    out.push(...utf8.encode(least(top)));
  }
  return Uint8Array.from(out);
}

/** What a form needs to know about a model's tokens. `marks`: those that stand for no text somebody could write. */
export type Letters = { bytesOf(id: number): Uint8Array; encode(text: string): number[]; encodeText(text: string): number[]; readonly size: number; readonly marks: readonly number[] };
/** Every token's bytes, looked up once for a model. One it has no letters for, a mark of its own among them, never fits. `eos`: what the model says when it's done. */
export class Alphabet {
  private readonly bytes: (Uint8Array | null)[];
  private readonly single = new Map<number, number>();
  constructor(private readonly tok: Letters, readonly eos: readonly number[]) {
    const not = new Set([...eos, ...tok.marks]);
    this.bytes = Array.from({ length: tok.size }, (_, id) => { const b = not.has(id) ? null : tok.bytesOf(id); return b?.length ? b : null; });
    this.bytes.forEach((b, id) => { if (b?.length === 1 && !this.single.has(b[0])) this.single.set(b[0], id); });
  }
  of(id: number) { return this.bytes[id] ?? null; }
  private readonly longers = new Map<string, number[]>();
  /** Tokens that begin with these bytes and go on past them. */
  longer(bytes: Uint8Array): number[] {
    const key = Array.from(bytes).join(',');
    let ids = this.longers.get(key);
    if (!ids) {
      ids = [];
      for (let id = 0; id < this.bytes.length; id++) { const b = this.bytes[id]; if (b && b.length > bytes.length && bytes.every((x, i) => b[i] === x)) ids.push(id); }
      this.longers.set(key, ids);
    }
    return ids;
  }
  /** Bytes as the tokens this model would read them as. They may begin in the middle of a letter. */
  read(bytes: Uint8Array): number[] {
    let from = 0;
    while (from < bytes.length && (bytes[from] & 0xc0) === 0x80) from++;
    const rest = new TextDecoder().decode(bytes.subarray(from)), ids = this.tok.encode(rest);
    // A field somebody named after one of the model's marks stays plain letters.
    return [...Array.from(bytes.subarray(0, from), (b) => this.single.get(b)!), ...(ids.every((id) => this.bytes[id]) ? ids : this.tok.encodeText(rest))];
  }
}

/** Words a field seldom goes on over. */
const STOPS = new Set('and at but by for from has have in is it on or that the then to was were which who will with'.split(' ')), MOST_GUESSED = 5;
const THOUSANDS = /(?<=\d),(?=\d{3}(?!\d))/g, WORD = /[\p{L}\p{N}]/u, NUMBER = /\p{N}/u, HOLDS = /[.@_:'’&+]/;
/**
 * The text an answer is about. What stands in a form is mostly cut out of it, so once a field has begun, the rest of the
 * word is there to be read, and often the words after it.
 */
export class Source {
  readonly text: string;
  private readonly low: string;
  /** Where the last paragraph begins. What is asked about a text mostly stands under it, and nothing is cut out of that. */
  private asks: number;
  /** The same text with its thousands run together, if it has any: "1,280" is mostly written down as 1280. */
  private readonly plain: Source | null;
  /** Where the commas stood that `plain` is without, counted in it. */
  private readonly commas: number[] = [];
  constructor(text: string) {
    this.text = text.replace(/\s+/g, ' ').trim();
    const above = text.trim().search(/\n\s*\n(?![^]*\n\s*\n)/);
    this.asks = above < 0 ? this.text.length : text.trim().slice(0, above).trimEnd().replace(/\s+/g, ' ').length;
    const plain = this.text.replace(THOUSANDS, (_, at: number) => { this.commas.push(at - this.commas.length); return ''; });
    this.plain = this.commas.length ? new Source(plain) : null;
    if (this.plain) this.plain.asks = this.asks - this.commas.filter((c, i) => c + i < this.asks).length;
    this.low = Array.from(this.text, (c) => (c.toLowerCase().length === c.length ? c.toLowerCase() : c)).join('');
  }
  /** Whether a word goes on across this place: inside "42.50" and "ana@fernbank.example" too, but not after "end." */
  private holds(at: number): boolean {
    const [a, b] = [this.text[at - 1], this.text[at]];
    if (a === undefined || b === undefined) return false;
    if (WORD.test(a) && WORD.test(b)) return true;
    const join = (c: string, before: string | undefined, after: string | undefined) => before !== undefined && after !== undefined && WORD.test(before) && WORD.test(after) && (HOLDS.test(c) || ((c === ',' || c === '-' || c === '/') && NUMBER.test(before) && NUMBER.test(after)));
    return join(a, this.text[at - 2], b) || join(b, a, this.text[at + 1]);
  }
  /** Where a field that begins like this was cut from, and what it reads there. */
  cut(begun: string, from: number): { source: Source; at: number } | null {
    const at = this.find(begun, from);
    if (at >= 0) return { source: this, at };
    const there = this.plain && /^\d/.test(begun) ? this.plain.find(begun, from - this.commas.filter((c, i) => c + i < from).length) : -1;
    return there >= 0 ? { source: this.plain!, at: there } : null;
  }
  /** A place in what `cut` gave, in this text. */
  here(source: Source, at: number): number { return source === this ? at : at + this.commas.filter((c) => c <= at).length; }
  /** Where a field that begins like this was cut from: the first place from `from` on, or before that. -1 when it wasn't. */
  find(begun: string, from: number): number {
    const next = (all: string, what: string, i: number): number => { let at = all.indexOf(what, i); while (at > 0 && this.holds(at)) at = all.indexOf(what, at + 1); return at; };
    // "L" is LHR before it is "leaves", and only then anything written another way.
    for (const i of from > 0 ? [from, 0] : [0]) for (const [all, what] of [[this.text, begun], [this.low, begun.toLowerCase()]]) { const at = next(all, what, i); if (at >= 0) return at; }
    return -1;
  }
  /** Where a field that has got this far probably ends: after as many words as it had last time, or before a mark or a word that usually ends one. */
  end(start: number, at: number, words: number | undefined): number {
    const { text } = this, numbers = NUMBER.test(text.slice(start, at)), name = /\p{Lu}/u.test(text[start]), done = (i: number) => i >= text.length || (!this.holds(i) && WORD.test(text[i - 1]));
    const stop = start < this.asks ? this.asks : text.length;
    let end = at;
    while (!done(end)) end++;
    for (;;) {
      const more = /^ ([^ ]+)/.exec(text.slice(end, Math.min(end + 60, stop)))?.[1], count = text.slice(start, end).split(' ').length;
      if (!more || !WORD.test(more[0]) || count >= (words ?? MOST_GUESSED) || STOPS.has(more.toLowerCase()) || (words === undefined && ((!numbers && NUMBER.test(more)) || (name && /\p{Ll}/u.test(more[0]))))) return end;
      end++;
      do end++; while (!done(end));
    }
  }
  /** Whether there is enough left after this place for something else. */
  more(at: number) { return (at <= this.asks ? this.asks : this.text.length) - at > 12; }
}

/** What a model is told about the form, under the question. Without a schema any JSON will do. */
export const askedFor = (schema?: unknown) => (schema === undefined ? 'Answer with one JSON object and nothing else.' : `Answer with JSON and nothing else, like this:\n${sketch(schema)}`);

/** One answer being written into a form. */
export class Pen {
  private places: Place[];
  /** Tokens to be written before the model is asked again. */
  private due: number[] = [];
  /** Tokens it was given, and whether the form was closed because the answer had no room left. */
  given = 0;
  cut = false;
  /** Room kept free for closing it: a row begun with the last tokens still has to end. */
  private spare: number;
  /** The fewest tokens an answer in this form can have, with room for closing it. */
  shortest: number;

  /** Everything written so far, and where in it the string begins that is being written. -1 outside of one. */
  private said: number[] = [];
  private from = -1;
  /** How far into the text the answer has got, and how many words each field had last time. */
  private read = 0;
  private readonly long = new Map<Part, number>();

  constructor(form: Part, private readonly abc: Alphabet, private readonly source: Source | null = null) {
    this.places = open({ top: form, at: 0, then: null });
    this.spare = 8 + Math.max(0, ...rowsIn(form).map((item) => abc.read(utf8.encode(least(item))).length));
    this.shortest = this.ending().length + this.spare;
  }

  /** Nothing can be added any more. */
  get full() { return !this.due.length && this.places.every((p) => !p); }

  private ending() { return this.abc.read(this.places.map(ending).reduce((a, b) => (b.length < a.length ? b : a))); }

  /** The next token when there is no choice about it, with `left` tokens to go. */
  next(left: number): number | undefined {
    if (!this.due.length) this.look(left);
    const id = this.due.shift();
    if (id !== undefined) this.given++;
    return id;
  }

  private look(left: number) {
    if (this.cut || this.full) return;
    // The end is only worked out when it could be near: from anywhere it is about as long as an empty form at most.
    if (left <= this.shortest + 2 * this.spare + 64) {
      const end = this.ending();
      if (end.length + this.spare >= left) { this.cut = true; this.due = end; this.places = [null]; return; }
    }
    this.due = this.run([]);
    for (const id of this.due) this.write(this.abc.of(id)!);
  }

  /** What was just written and all that has to follow it, as the tokens the model would read it as. */
  private run(from: readonly number[]): number[] {
    const run = [...from];
    let at = this.places;
    for (let b = sole(at); b >= 0; b = sole(at)) { run.push(b); at = step(at, b); }
    if (run.length === from.length) return [];
    const ids = this.abc.read(Uint8Array.from(run));
    // A space belongs to the word or number after it, which is the model's to choose.
    if (run.length > from.length + 1 && at.some((p) => p) && /\s$/.test(new TextDecoder().decode(this.abc.of(ids.at(-1)!)!))) ids.pop();
    // So does the bracket that opens a list when a token of the model's goes on past it, as `":["` and `":[]` go past `":[`:
    // the model chooses between them in the pass it is asked anyway, and after `":[` by itself it would seldom say a quote.
    else if (ids.length && at.some((p) => p)) {
      const last = this.abc.of(ids.at(-1)!)!, begins = run.length - last.length;
      if (last.at(-1) === 0x5b && begins >= from.length) {
        const before = walk(this.places, Uint8Array.from(run.slice(from.length, begins)));
        if (this.abc.longer(last).some((id) => walk(before, this.abc.of(id)!).length > 0)) ids.pop();
      }
    }
    return ids;
  }

  private write(bytes: Uint8Array) {
    for (const b of bytes) {
      const was = this.places[0]?.top;
      this.places = step(this.places, b);
      this.said.push(b);
      const now = this.places[0];
      if (this.from >= 0 && now?.top !== was) this.closed(was!);
      if (now?.top.k === 'words') { if (now.at === 0) this.from = this.said.length; } else this.from = -1;
    }
  }
  private get begun() { return new TextDecoder().decode(Uint8Array.from(this.said.slice(this.from))); }
  /** A field is written: how long it was, and where in the text it stood. */
  private closed(field: Part) {
    const v = this.begun.slice(0, -1), at = this.source && v ? this.source.cut(v, this.read) : null;
    this.long.set(field, v.split(' ').length);
    if (at) this.read = this.source!.here(at.source, at.at + v.length);
  }

  /** The same form, as far as it is written, to go on with apart from this one. */
  copy(): Pen {
    const p = new Pen(NOTHING, this.abc, this.source);
    p.given = this.given;
    p.spare = this.spare; p.shortest = this.shortest; p.places = this.places; p.due = [...this.due]; p.cut = this.cut; p.said = this.said.slice(Math.max(0, this.from)); p.from = this.from < 0 ? -1 : 0; p.read = this.read;
    for (const [k, v] of this.long) p.long.set(k, v);
    return p;
  }

  /**
   * What probably comes next, to be tried in the same trip: the rest of the field as it stands in the text, the end of it,
   * and what the form has between it and the next. `asked`: which of these the model has to agree with.
   */
  guess(most: number): { id: number; asked: boolean }[] {
    const top = this.places[0]?.top, out: { id: number; asked: boolean }[] = [];
    if (!this.source || this.from < 0 || this.places.length !== 1 || top?.k !== 'words' || this.due.length || (this.places[0]!.at & 15) !== LETTER) return out;
    const begun = this.begun, cut = begun.trim() ? this.source.cut(begun, this.read) : null;
    if (!cut || begun.includes('\\')) return out;
    const { source, at } = cut, end = source.end(at, at + begun.length, this.long.get(top)), rest = source.text.slice(at + begun.length, end), pen = this.copy();
    const ahead = (ids: number[]) => { for (const id of ids) { if (out.length >= most || !pen.fits(id)) return false; out.push({ id: pen.take(id), asked: true }); } return true; };
    if (/["\\]/.test(rest) || (rest && !ahead(this.abc.read(utf8.encode(rest))))) return out;
    // The mark that ends a field goes with what follows it.
    let after = this.places[0]!.then, close = '"';
    for (; after?.top.k === 'text'; after = after.then) close += new TextDecoder().decode(after.top.bytes);
    if (after?.top.k === 'list') close += source.more(end) ? after.top.gap : after.top.close;
    if (!ahead(this.abc.read(utf8.encode(close)).slice(0, 1))) return out;
    for (let id; out.length < most && (id = pen.next(1e6)) !== undefined;) out.push({ id, asked: false });
    return out;
  }

  /** Whether the model may say this here. */
  fits = (id: number): boolean => {
    if (this.abc.eos.includes(id)) return this.places.some((p) => !p);
    const bytes = this.abc.of(id);
    return !!bytes && walk(this.places, bytes).length > 0;
  };

  /**
   * Writes what the model said, and gives back the token that stands for it. A field may be ended with a quote, or a quote
   * and a comma: the same thing in the form, so it goes on with the token that text usually has there.
   */
  take(id: number): number {
    if (this.abc.eos.includes(id)) { this.places = [null]; return id; }
    const bytes = this.abc.of(id)!;
    this.write(bytes);
    const [first, ...rest] = this.run(Array.from(bytes));
    if (first === undefined) return id;
    const all = [first, ...rest].flatMap((t) => Array.from(this.abc.of(t)!));
    this.write(Uint8Array.from(all.slice(bytes.length)));
    this.due = rest;
    return first;
  }
}

/** The one byte that can come next, or -1 when there are several, or it may end here. */
function sole(places: readonly Place[]): number {
  let b = -1;
  for (const p of places) {
    if (p?.top.k !== 'text') return -1;
    const mine = p.top.bytes[p.at];
    if (b >= 0 && b !== mine) return -1;
    b = mine;
  }
  return b;
}

const NOTHING: Part = { k: 'text', bytes: new Uint8Array(0) };

function rowsIn(p: Part): Part[] {
  return p.k === 'list' ? [p.item, ...rowsIn(p.item)] : p.k === 'row' || p.k === 'either' ? p.of.flatMap(rowsIn) : [];
}

export type Form = Part;
