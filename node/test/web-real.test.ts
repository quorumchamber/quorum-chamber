// The browser makes a real seat with the same code as the node, and arrives at the same fingerprint.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Checkpoint } from '../src/glm/checkpoint.ts';
import { GLM_EXPERT, packExpert } from '../src/glm/q4.ts';
import { randomInputs } from '../src/glm/trial.ts';
import { leafHash } from '../src/model/merkle.ts';
import { published } from './published.ts';

const web = new URL('../../web/src/lib/', import.meta.url), node = new URL('../src/glm/', import.meta.url);

test('the site packs and reads with the very files the node uses', () => {
  for (const f of ['pack4.ts', 'pack4.wasm.ts', 'checkpoint.ts']) assert.ok(readFileSync(new URL(f, web)).equals(readFileSync(new URL(f, node))), `run "npm run data" in web/: ${f} differs`);
});

test('a seat made in the page has the fingerprint the node gives it, and a portrait', async () => {
  const { READ_BYTES, REAL_SEATS, chairs, leaf, neurons, placeOf } = await import(new URL('real.ts', web).href);
  assert.equal(READ_BYTES, 75_497_472);
  assert.equal(REAL_SEATS, 19_200);
  assert.deepEqual([placeOf(0), placeOf(7231), placeOf(19_199)], [{ layer: 3, expert: 0 }, { layer: 31, expert: 63 }, { layer: 77, expert: 255 }]);
  const { hidden, inter } = GLM_EXPERT, some = (seed: number) => Float32Array.from(randomInputs(1, hidden * inter, seed)[0], (v) => v * 0.02);
  const gate = some(1);
  // One loud neuron: it has to be the brightest light, and only for what opens it.
  for (let c = 0; c < hidden; c++) gate[640 * hidden + c] *= 8;
  const blob = packExpert(gate, some(2), some(3));
  assert.equal(Buffer.from(await leaf(7231, blob)).toString('hex'), leafHash(7231, blob).toString('hex'));
  const lit = neurons(blob);
  assert.equal(lit.gate[640], 1);
  assert.ok(lit.gate.filter((v: number) => v === 1).length < 20 && lit.up[640] < 1);
  const at = chairs();
  assert.equal(at.length, inter);
  assert.equal(new Set(at.map((c: { x: number; y: number }) => `${c.x.toFixed(4)} ${c.y.toFixed(4)}`)).size, inter);
  assert.ok(at.every((c: { x: number; y: number }) => c.y > -1e-9 && Math.hypot(c.x, c.y) <= 1 + 1e-9));
});

test('reading reports every byte as it arrives, and refuses a short or a long answer', async () => {
  const m = await published([5]), from = new Checkpoint(m.base, 1);
  const e = await from.find('model.layers.3.mlp.experts.5.gate_proj.weight');
  let heard = 0;
  from.heard = (b) => { heard += b; };
  const got = await from.get(e.file, e.from, e.to);
  assert.equal(heard, got.length);
  assert.ok(Buffer.from(got).equals(m.raw.get(5)!.gate));
  await assert.rejects(from.get(e.file, m.total - 4, m.total + 400), /could not read/);
  await m.close();
});
