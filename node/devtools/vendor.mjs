// The last step of the build. What the command takes from other people's packages goes into dist/vendor, only the parts it uses,
// so whoever types `npx quorumchamber` fetches one small package instead of fifty.
import { build } from 'esbuild';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), DIST = join(ROOT, 'dist'), OUT = join(DIST, 'vendor');
const FROM = /^import\s+(?:(\w+)\s*,?\s*)?(?:\{([^}]*)\}\s*)?from\s+['"]([^'".][^'"]*)['"];?$/gm;

// Only what goes out with the package: our servers run from src, next to the packages themselves.
const kept = new Set(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).files.filter((f) => f.startsWith('!')).map((f) => join(ROOT, f.slice(1))));
const files = readdirSync(DIST, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.js')).map((f) => join(DIST, f)).filter((f) => !kept.has(f));
const want = new Map();
const theirs = (name) => !name.startsWith('node:');
for (const f of files) for (const [, whole, some, name] of readFileSync(f, 'utf8').matchAll(FROM)) {
  if (!theirs(name)) continue;
  const names = want.get(name) ?? want.set(name, new Set()).get(name);
  if (whole) names.add('default');
  for (const s of (some ?? '').split(',')) if (s.trim()) names.add(s.trim().split(/\s+as\s+/)[0]);
}
const nick = (name) => name.replace(/^@/, '').replace(/[^\w]+/g, '-').replace(/-js$/, '');
const stdin = Object.fromEntries([...want].map(([name, names]) => [nick(name), `export { ${[...names].sort().join(', ')} } from '${name}';`]));

rmSync(OUT, { recursive: true, force: true });
const made = await build({
  entryPoints: Object.keys(stdin).map((n) => ({ in: `entry:${n}`, out: n })),
  outdir: OUT, bundle: true, splitting: true, format: 'esm', platform: 'node', target: 'node22', mainFields: ['module', 'main'], conditions: ['import'],
  minifySyntax: true, minifyWhitespace: true, legalComments: 'none', metafile: true, logLevel: 'warning', absWorkingDir: ROOT,
  // ws looks for these two and does without them.
  external: ['bufferutil', 'utf-8-validate'],
  banner: { js: "import { createRequire as __need } from 'node:module'; const require = __need(import.meta.url);" },
  plugins: [{ name: 'entry', setup(b) {
    // web3.js brings node-fetch for a Node without fetch. This one has it, and node-fetch would print a warning at every start.
    b.onResolve({ filter: /^node-fetch$/ }, () => ({ path: 'fetch', namespace: 'own' }));
    b.onLoad({ filter: /.*/, namespace: 'own' }, () => ({ contents: 'export default globalThis.fetch;' }));
    b.onResolve({ filter: /^entry:/ }, ({ path }) => ({ path: path.slice(6), namespace: 'entry' }));
    b.onLoad({ filter: /.*/, namespace: 'entry' }, ({ path }) => ({ contents: stdin[path], resolveDir: ROOT }));
  } }],
});

for (const f of files) {
  const s = readFileSync(f, 'utf8');
  const t = s.replace(FROM, (line, _whole, _some, name) => {
    if (!theirs(name)) return line;
    const to = relative(dirname(f), join(OUT, `${nick(name)}.js`)).split(sep).join('/');
    return line.replace(/(['"])[^'"]+\1;?$/, `"${to.startsWith('.') ? to : `./${to}`}";`);
  });
  if (t !== s) writeFileSync(f, t);
}

// Their licences go along with their code.
const homes = new Set();
for (const input of Object.keys(made.metafile.inputs)) {
  let at = dirname(join(ROOT, input));
  if (!input.includes('node_modules')) continue;
  while (!existsSync(join(at, 'package.json')) || !JSON.parse(readFileSync(join(at, 'package.json'), 'utf8')).name) at = dirname(at);
  homes.add(at);
}
const notes = [...homes].map((at) => {
  const { name, version, license } = JSON.parse(readFileSync(join(at, 'package.json'), 'utf8'));
  const file = readdirSync(at).find((f) => /^(licen[cs]e|copying)(\.|-|$)/i.test(f));
  return { name, text: `${name} ${version} (${license ?? 'see below'})\n\n${file ? readFileSync(join(at, file), 'utf8').trim() : 'The package came without a licence file; the name of the licence is from its package.json.'}` };
}).sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(join(OUT, 'LICENSES.txt'), `dist/vendor is made of parts of these packages.\n\n${notes.map((n) => n.text).join(`\n\n${'-'.repeat(80)}\n\n`)}\n`);
const kb = readdirSync(OUT).reduce((n, f) => n + readFileSync(join(OUT, f)).length, 0) / 1000;
console.log(`dist/vendor: ${Math.round(kb)} KB from ${notes.length} packages (${notes.map((n) => n.name).join(', ')})`);
