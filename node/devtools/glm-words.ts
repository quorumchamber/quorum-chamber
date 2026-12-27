// Packs GLM's published tokenizer.json (20 MB) into the list web/src/lib/words.ts reads: npx tsx devtools/glm-words.ts <tokenizer.json> [out, default ../web/public/glm.words]
// Then cuts the texts named after it with both this list and the full file and says whether every token is the same.
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { Tokenizer } from '../src/real/tokenizer.ts';
import { Words } from '../../web/src/lib/words.ts';

const [from, to = '../web/public/glm.words', ...texts] = process.argv.slice(2), raw = readFileSync(from), file = JSON.parse(raw.toString());
// The published file writes a byte as a letter one can print. This takes it back.
const bytes: number[] = []; for (let b = 33; b <= 126; b++) bytes.push(b); for (let b = 161; b <= 172; b++) bytes.push(b); for (let b = 174; b <= 255; b++) bytes.push(b);
const plain = new Map(bytes.map((b) => [String.fromCharCode(b), b])); let n = 0; for (let b = 0; b < 256; b++) if (!bytes.includes(b)) plain.set(String.fromCharCode(256 + n++), b);
const list: string[] = []; for (const [s, id] of Object.entries(file.model.vocab as Record<string, number>)) list[id] = s;
const out: number[] = [];
for (const s of list) { const b = [...s].map((c) => plain.get(c)!); if (b.includes(undefined as never)) throw new Error(`a letter not known: ${s}`); if (b.length < 255) out.push(b.length); else out.push(255, b.length >> 8, b.length & 255); for (const x of b) out.push(x); }
const packed = Uint8Array.from(out), zipped = gzipSync(packed, { level: 9 });
writeFileSync(to, zipped);
console.log(`${list.length} pieces, ${packed.length} bytes, ${zipped.length} zipped; from ${createHash('sha256').update(raw).digest('hex')}`);
const t0 = performance.now(), small = new Words(packed), t1 = performance.now(), full = new Tokenizer(file); console.log(`list ready in ${(t1 - t0).toFixed(0)} ms`);
let same = 0; for (const p of texts) {
  const t = readFileSync(p, 'utf8'), a = performance.now(), mine = small.cut(t), b = performance.now(), its = full.encodeText(t);
  const ok = mine.length === its.length && mine.every((x, i) => x === its[i]); if (ok) same++; else console.log('DIFFERS', p, mine.length, its.length, mine.findIndex((x, i) => x !== its[i]));
  if (texts.length < 12) console.log(p.split('/').at(-1), mine.length, 'tokens', t.length, 'letters', (b - a).toFixed(0), 'ms');
}
if (texts.length) console.log(`${same} of ${texts.length} texts the same to the token`);
