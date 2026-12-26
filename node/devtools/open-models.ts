// Every big open model released this year, and how many experts it is made of.
// Reads only public listings, configs and weight indexes (names of tensors, no weights).
//   npx tsx devtools/open-models.ts            print
//   npx tsx devtools/open-models.ts write      also write web/src/data/open-models.json
import { writeFileSync } from 'node:fs';

const HF = 'https://huggingface.co';
const YEAR = '2026';
const LIKES = 1000;
const SIZE = 100e9;
/** Listed without a size on Hugging Face; the size is in the name. */
const NAMED: Record<string, number> = { 'mistralai/Mistral-Large-4-1T-A52B': 1e12, 'mistralai/NemoChonk-Flash-422B-A24B-Preview': 422e9 };

type Listed = { id: string; likes: number; createdAt: string; safetensors?: { total?: number } };
type Obj = Record<string, unknown>;

async function json<T>(url: string): Promise<T | null> {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'curl/8' }, signal: AbortSignal.timeout(60_000) });
      if (r.ok) return (await r.json()) as T;
      if (r.status === 404 || r.status === 401 || r.status === 403) return null;
    } catch { /* again */ }
  }
  throw new Error(`could not read ${url}`);
}

/** The part of a config that names the experts, wherever the model family keeps it. */
function shape(c: Obj) {
  const whole = (c.num_hidden_layers ?? c.n_layers) as number;
  const parts = [c, ...Object.values(c).filter((v): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v))];
  for (const p of parts) {
    const experts = ['n_routed_experts', 'num_local_experts', 'num_experts', 'moe_num_experts'].map((k) => p[k]).find((v) => typeof v === 'number' && v > 1);
    if (experts) return { experts: experts as number, layers: (p.num_hidden_layers ?? whole) as number, topK: (p.num_experts_per_tok ?? p.num_experts_per_token) as number };
  }
  return null;
}

/** Layers of the main model that carry experts, from the names of its tensors. */
function expertLayers(names: string[], layers: number) {
  const seen = new Set<number>();
  for (const n of names) {
    if (/visual|vision|audio|mtp|draft|dspark/i.test(n)) continue;
    const m = /(?:^|\.)(?:layers|blocks|h)\.(\d+)\..*expert/.exec(n);
    if (m && Number(m[1]) < layers && !/shared_expert/.test(n)) seen.add(Number(m[1]));
  }
  return seen.size;
}

const list = await json<Listed[]>(`${HF}/api/models?sort=likes&direction=-1&limit=1000&expand[]=likes&expand[]=createdAt&expand[]=safetensors`);
if (!list) throw new Error('no listing');
if (list.at(-1)!.likes >= LIKES) throw new Error('the listing stops above the cut, read more of it');
const big = list.filter((m) => m.createdAt.startsWith(YEAR) && m.likes >= LIKES && (m.safetensors?.total ?? NAMED[m.id] ?? 0) >= SIZE);

const rows = await Promise.all(big.map(async (m) => {
  const cfg = (await json<Obj>(`${HF}/${m.id}/resolve/main/config.json`)) ?? (await json<Obj>(`${HF}/${m.id}/resolve/main/params.json`));
  const s = cfg && shape(cfg);
  const at = (f: string) => json<{ weight_map: Obj }>(`${HF}/${m.id}/resolve/main/${f}.safetensors.index.json`);
  const index = (await at('model')) ?? (await at('consolidated'));
  const names = index ? Object.keys(index.weight_map) : [];
  return { id: m.id, likes: m.likes, params: m.safetensors?.total ?? NAMED[m.id], opened: m.createdAt.slice(0, 10), ...(s ?? { experts: 0, layers: 0, topK: 0 }), expertLayers: s ? expertLayers(names, s.layers) : 0, tensors: names.length };
}));
rows.sort((a, b) => b.expertLayers * b.experts - a.expertLayers * a.experts || b.likes - a.likes);
const blank = rows.filter((r) => r.experts && !r.expertLayers);
if (blank.length) throw new Error(`no expert tensors found in ${blank.map((r) => r.id).join(', ')}`);
for (const r of rows) console.log(`${r.id.padEnd(40)} ${String(r.likes).padStart(6)}  ${r.opened}  ${r.expertLayers}/${r.layers} × ${r.experts} = ${(r.expertLayers * r.experts).toLocaleString('en-US')}  top ${r.topK}  (${r.tensors} tensors)`);
console.log(`${rows.length} open models over ${SIZE / 1e9}B with ${LIKES}+ likes released in ${YEAR}; made of experts: ${rows.filter((r) => r.experts).length}`);

if (process.argv[2] === 'write') {
  const out = { read: new Date().toISOString().slice(0, 10), likes: LIKES, size: SIZE, year: YEAR, models: rows.map(({ tensors: _, ...r }) => r) };
  writeFileSync(new URL('../../web/src/data/open-models.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
}
