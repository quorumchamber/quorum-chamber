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

function build(name: string, text: string) {
  const features = { simd: true, threads: true };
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
