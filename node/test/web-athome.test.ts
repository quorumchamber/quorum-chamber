// What the "Run it at home" part of the GLM pages says fits, and the command it hands out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { best, command, FILES, FROM_DISK, fromDisk, needs, SPEEDS } from '../../web/src/lib/athome.ts';
import { MEMORY } from '../../web/src/lib/fits.ts';

test('the biggest file that fits next to a conversation is the one to take, and small computers get none', () => {
  assert.deepEqual(MEMORY.map((gb) => best('GLM-5.4', gb)?.quant ?? null), [...Array(8).fill(null), 'IQ2_S', 'Q4_K_M']);
  assert.deepEqual(MEMORY.map((gb) => best('GLM-5.2', gb)?.quant ?? null), [...Array(8).fill(null), 'UD-IQ2_M', 'UD-Q4_K_XL']);
  assert.equal(best('GLM-5.4', 189), null, 'the file alone fits, the conversation doesn’t');
  assert.equal(best('GLM-5.4', 190)?.quant, 'IQ1_M');
});

test('files go from small to big, and a bigger one is never worse', () => {
  for (const { files } of Object.values(FILES)) for (const [i, f] of files.entries()) if (i) { assert.ok(needs(f) > needs(files[i - 1])); assert.ok((f.same ?? 1) >= (files[i - 1].same ?? 0)); }
});

test('the command names the repository and the file', () => {
  assert.equal(command('GLM-5.4', FILES['GLM-5.4'].files[1]), 'llama-server -hf Xylolabs/GLM-5.4-GGUF:IQ2_S -c 32768 -fitt 4096 --jinja');
});

test('every speed has somebody behind it, fastest first', () => {
  assert.deepEqual(SPEEDS.map((x) => x.rate), SPEEDS.map((x) => x.rate).sort((a, b) => b - a));
  for (const x of SPEEDS) assert.match(x.url, /^https:\/\/(huggingface\.co|discuss\.huggingface\.co|forums\.developer\.nvidia\.com)\//);
});

test('without room for a file, the page points at the closest computer somebody ran it on from an SSD', () => {
  assert.deepEqual(MEMORY.map((gb) => fromDisk(gb)?.gb ?? null), [null, 16, 24, 32, 32, 32, 32, 128, 128, 128]);
  for (const x of FROM_DISK.filter((d) => SPEEDS.some((y) => y.url === d.url && y.machine.includes(`${d.gb} GB`)))) assert.ok(SPEEDS.some((y) => y.url === x.url && y.rate === x.rate));
});
