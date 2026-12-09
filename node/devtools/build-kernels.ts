import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import wabt from 'wabt';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../src/real');
const w = await wabt();
const mod = w.parseWat('kernels.wat', readFileSync(join(dir, 'kernels.wat'), 'utf8'), { simd: true });
mod.validate();
const { buffer } = mod.toBinary({});
writeFileSync(
  join(dir, 'kernels.wasm.ts'),
  `// Built from kernels.wat by devtools/build-kernels.ts. Do not edit.\nexport const KERNELS_WASM = '${Buffer.from(buffer).toString('base64')}';\n`,
);
console.log(`kernels.wasm.ts: ${buffer.length} bytes`);
