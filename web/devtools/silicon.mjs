// Makes the silicon photos behind Holders and Take a seat (public/silicon/<name>.webp at 1920 and 960 wide) from the
// Wikimedia Commons originals: cropped to the part that sits in the site's spectrum (the wafer's violet side, one
// bank of the memory die with its edge and pads), graded close to the original light so the silicon reads as silicon;
// the section's own gradients keep the headline and panels readable.
//   node web/devtools/silicon.mjs
// Sources: the wafer is Rob Bulmahn's (CC BY 2.0, credited in the site footer), the memory die Fritzchens Fritz's (CC0),
// both from Wikimedia Commons. Run from the repo root or web/.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(WEB, 'package.json'));
const sharp = require(require.resolve('sharp', { paths: [join(WEB, 'node_modules/.pnpm/node_modules'), WEB] }));

const PHOTOS = [
  {
    name: 'wafer',
    url: 'https://upload.wikimedia.org/wikipedia/commons/6/66/5C2A5961R_%E2%80%93_Silicon_Wafer_20200519.jpg',
    crop: { x: 0, y: 0.16, w: 0.5, h: 0.62 },
    grade: { brightness: 1.08, saturation: 0.92 },
  },
  {
    name: 'dram',
    url: 'https://upload.wikimedia.org/wikipedia/commons/b/b9/SAMSUNG%40DDR-SDRAM%4064MBit%40K4D62323HA-QC60_Stack-DSC03539-DSC03556_-_ZS-DMap.jpg',
    crop: { x: 0, y: 0.47, w: 0.55, h: 0.53 },
    grade: { brightness: 1.18, saturation: 0.9, hue: 28 },
  },
];

const out = join(WEB, 'public', 'silicon');
mkdirSync(out, { recursive: true });
for (const p of PHOTOS) {
  const cache = join(tmpdir(), `quorum-silicon-${p.name}.jpg`);
  if (!existsSync(cache)) {
    const res = await fetch(p.url, { headers: { 'user-agent': 'quorum-site-assets/1.0' } });
    if (!res.ok) throw new Error(`${p.name}: ${res.status}`);
    writeFileSync(cache, Buffer.from(await res.arrayBuffer()));
  }
  const src = readFileSync(cache);
  const meta = await sharp(src).metadata();
  const region = { left: Math.round(p.crop.x * meta.width), top: Math.round(p.crop.y * meta.height), width: Math.round(p.crop.w * meta.width), height: Math.round(p.crop.h * meta.height) };
  for (const [w, suffix] of [[1920, ''], [960, '-960']]) {
    const file = join(out, `${p.name}${suffix}.webp`);
    await sharp(src).extract(region).resize({ width: w }).modulate(p.grade).webp({ quality: w > 1000 ? 74 : 70, effort: 6 }).toFile(file);
    console.log('wrote', file);
  }
}
