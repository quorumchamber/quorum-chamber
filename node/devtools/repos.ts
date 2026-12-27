// Counts well-known projects in GLM-5.2's tokens for the shelf on /repo/: npx tsx devtools/repos.ts "<name>=<clone>" … (shallow clones from GitHub, every file read).
// Writes web/src/data/repos.json: which commit, how many tokens, and how they fall over its folders.
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { docs } from '../../web/src/lib/readme.ts';
import { isText, leftOut, parts, verdict } from '../../web/src/lib/repo.ts';
import { Words } from '../../web/src/lib/words.ts';

const w = new Words(gunzipSync(readFileSync('../web/public/glm.words'))), git = (dir: string, ...a: string[]) => execFileSync('git', a, { cwd: dir, maxBuffer: 1e9 }).toString();
const out = process.argv.slice(2).map((x) => {
  const [name, dir] = x.split('='), counted: [string, number][] = [], files: { path: string; size: number }[] = [];
  for (const f of git(dir, 'ls-files', '-z').split('\0').filter(Boolean)) {
    const at = `${dir}/${f}`, s = lstatSync(at); if (!s.isFile() || leftOut(f, s.size)) continue; files.push({ path: f, size: s.size });
    const b = readFileSync(at); if (isText(b)) counted.push([f, w.count(b.toString('utf8'))]);
  }
  const tokens = counted.reduce((n, c) => n + c[1], 0), repo = git(dir, 'remote', 'get-url', 'origin').trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '');
  console.log(name.padEnd(12), tokens, 'tokens', counted.length, 'files', verdict(tokens));
  return { name, repo, commit: git(dir, 'rev-parse', 'HEAD').trim(), files: counted.length, tokens, parts: parts(counted), docs: docs(files) };
});
writeFileSync('../web/src/data/repos.json', `${JSON.stringify({ counted: new Date().toISOString().slice(0, 10), repos: out }, null, 1)}\n`);
