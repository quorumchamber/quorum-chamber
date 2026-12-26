import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import wabt from 'wabt';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../src/real');
const w = await wabt();
const wat = readFileSync(join(dir, 'kernels.wat'), 'utf8');
const OWN = '(memory (export "mem") 1 65536)';
if (!wat.includes(OWN)) throw new Error(`kernels.wat must declare ${OWN}`);
const SHARED = '(import "env" "mem" (memory 1 32768 shared))';

function build(name: string, text: string, relaxed = false) {
  const features = { simd: true, threads: true, relaxed_simd: relaxed };
  const mod = w.parseWat(name, text, features);
  (mod as unknown as { validate(f: typeof features): void }).validate(features);
  return Buffer.from(mod.toBinary({}).buffer);
}

const own = build('kernels.wat', wat);
const shared = build('kernels.shared.wat', wat.replace(OWN, SHARED));
writeFileSync(
  join(dir, 'kernels.wasm.ts'),
  `// Built from kernels.wat by devtools/build-kernels.ts. Do not edit.\n` +
    `export const KERNELS_WASM = '${own.toString('base64')}';\n` +
    `/** The same kernels on an imported shared memory, so worker threads can split one matmul by rows. */\n` +
    `export const KERNELS_WASM_SHARED = '${shared.toString('base64')}';\n`,
);
console.log(`kernels.wasm.ts: ${own.length} bytes, shared ${shared.length} bytes`);

const past = build('past.wat', readFileSync(join(dir, 'past.wat'), 'utf8'));
writeFileSync(join(dir, 'past.wasm.ts'), `// Built from past.wat by devtools/build-kernels.ts. Do not edit.\nexport const PAST_WASM = '${past.toString('base64')}';\n`);
console.log(`past.wasm.ts: ${past.length} bytes`);

const glm = join(dirname(fileURLToPath(import.meta.url)), '../src/glm');
const q4 = build('q4.wat', readFileSync(join(glm, 'q4.wat'), 'utf8'));
const dot = build('q4-dot.wat', readFileSync(join(glm, 'q4-dot.wat'), 'utf8'), true);
writeFileSync(
  join(glm, 'q4.wasm.ts'),
  `// Built from q4.wat and q4-dot.wat by devtools/build-kernels.ts. Do not edit.\n` +
    `export const Q4_WASM = '${q4.toString('base64')}';\n` +
    `/** The same matmul on the dot-product instruction, where the machine has it. */\n` +
    `export const Q4_DOT_WASM = '${dot.toString('base64')}';\n`,
);
console.log(`q4.wasm.ts: ${q4.length} bytes, dot ${dot.length} bytes`);

const alike = (name: string, relaxed = false) => { const text = readFileSync(join(glm, name), 'utf8'); if (!text.includes(OWN)) throw new Error(`${name} must declare ${OWN}`); return build(name, text.replace(OWN, SHARED), relaxed); };
const q4s = alike('q4.wat'), dots = alike('q4-dot.wat', true);
writeFileSync(
  join(glm, 'q4.shared.ts'),
  `// Built from q4.wat and q4-dot.wat by devtools/build-kernels.ts. Do not edit.\n` +
    `// The kernels of q4.wasm.ts on a memory they are given, so every thread of a server reads one copy of the weights.\n` +
    `export const Q4_SHARED_WASM = '${q4s.toString('base64')}';\n` +
    `export const Q4_DOT_SHARED_WASM = '${dots.toString('base64')}';\n`,
);
console.log(`q4.shared.ts: ${q4s.length} bytes, dot ${dots.length} bytes`);

const pack = build('pack4.wat', readFileSync(join(glm, 'pack4.wat'), 'utf8'));
writeFileSync(join(glm, 'pack4.wasm.ts'), `// Built from pack4.wat by devtools/build-kernels.ts. Do not edit.\nexport const PACK4_WASM = '${pack.toString('base64')}';\n`);
console.log(`pack4.wasm.ts: ${pack.length} bytes`);

const delta = build('delta.wat', readFileSync(join(glm, 'delta.wat'), 'utf8'));
writeFileSync(join(glm, 'delta.wasm.ts'), `// Built from delta.wat by devtools/build-kernels.ts. Do not edit.\nexport const DELTA_WASM = '${delta.toString('base64')}';\n`);
console.log(`delta.wasm.ts: ${delta.length} bytes`);

const notes = build('notes.wat', readFileSync(join(glm, 'notes.wat'), 'utf8'));
writeFileSync(join(glm, 'notes.wasm.ts'), `// Built from notes.wat by devtools/build-kernels.ts. Do not edit.\nexport const NOTES_WASM = '${notes.toString('base64')}';\n`);
console.log(`notes.wasm.ts: ${notes.length} bytes`);
