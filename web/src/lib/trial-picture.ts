// What "Run a seat" gives to keep: the visitor's own numbers on the chamber paper, the graphics card in violet when it took part.
import { CX, CY, FLOOR_HEX, SEAT_HEX, SEATS } from '@/components/Mark';

export type Ran = { one: number; all: number; cores: number; card: { rate: number } | null; print: string; same: boolean };

const W = 1600, H = 900, SIDE = 88, PAPER = '#f2efe6', INK = '#0d1424', SOFT = '#4a5468', QUIET = '#7a8294', VIOLET = '#5b3df5';
const n = (v: number) => Math.round(v).toLocaleString('en-US');

/** The headline: the fastest thing that answered, and what it was. */
export const best = (r: Ran): { what: string; rate: number } =>
  r.card && r.card.rate > r.all ? { what: 'My graphics card', rate: r.card.rate } : { what: r.cores > 1 ? `My ${r.cores} cores` : 'My computer', rate: r.all };

/** Each number of the run, in words. */
export const lines = (r: Ran): string[] => {
  const out = [`${n(r.one)} calls a second on one core`];
  if (r.cores > 1) out.push(`${n(r.all)} on ${r.cores} cores`);
  if (r.card) out.push(`${n(r.card.rate)} on the graphics card${r.same ? ', same bytes' : ''}`);
  return out;
};

/** The words that go with the picture in a post. */
export const told = (r: Ran, beat = 0): string => `My computer just worked a GLM-5.2 size seat in a browser tab.\n\n${lines(r).join('\n')}${beat ? `\n\nThat beats a friend’s ${n(beat)}.` : ''}\n\nCan yours beat it? @quorumchamber`;

export function drawTrial(c: HTMLCanvasElement, r: Ran, face: string, mono: string): void {
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  const write = (text: string, x: number, y: number, size: number, weight: number, color: string, align: CanvasTextAlign = 'left', font = face) => {
    g.font = `${weight} ${size}px ${font}`; g.letterSpacing = size >= 60 ? `${-0.04 * size}px` : '0px'; g.textAlign = align; g.fillStyle = color; g.fillText(text, x, y);
    return g.measureText(text).width;
  };
  g.fillStyle = PAPER; g.fillRect(0, 0, W, H);
  g.textBaseline = 'alphabetic';

  const hex = (x: number, y: number, size: number, color: string) => {
    g.fillStyle = color; g.beginPath();
    for (let i = 0; i < 6; i++) { const a = (Math.PI / 180) * (30 + 60 * i); g.lineTo(x + size * Math.cos(a), y + size * Math.sin(a)); }
    g.fill();
  };
  const tile = 58, tx = SIDE, ty = 58, k = tile / 32;
  g.fillStyle = '#05080e'; g.beginPath(); g.roundRect(tx, ty, tile, tile, 13); g.fill();
  for (const p of SEATS) hex(tx + p.x * k, ty + p.y * k, SEAT_HEX * k, p.fill);
  hex(tx + CX * k, ty + CY * k, FLOOR_HEX * k, '#edf1f7');
  const brand = write('Quorum', tx + tile + 18, ty + 41, 34, 600, INK);
  write('GLM-5.2 in 19,200 seats', tx + tile + 18 + brand + 22, ty + 41, 34, 400, '#5a6476');

  const top = best(r), line = `${n(top.rate)} seat calls a second.`;
  write(`${top.what} worked`, SIDE - 4, 252, 96, 600, INK);
  const lead = n(top.rate);
  const w = write(lead, SIDE - 4, 354, 96, 600, VIOLET);
  write(line.slice(lead.length), SIDE - 4 + w, 354, 96, 600, INK);
  write('A seat the size of GLM-5.2’s: 37.7 million weights, 6,144 numbers in and out.', SIDE, 416, 32, 400, SOFT);

  const rows: [string, number | null, string][] = [['One core', r.one, 'rgba(13, 20, 36, 0.28)']];
  if (r.cores > 1) rows.push([`${r.cores} cores`, r.all, 'rgba(13, 20, 36, 0.5)']);
  rows.push(['Graphics card', r.card?.rate ?? null, VIOLET]);
  const most = Math.max(...rows.map(([, v]) => v ?? 0)), left = SIDE + 250, right = W - SIDE - 190, gap = 64;
  rows.forEach(([name, v, color], i) => {
    const y = 500 + i * gap;
    write(name, SIDE, y + 12, 32, 500, INK);
    g.fillStyle = 'rgba(13, 20, 36, 0.07)'; g.beginPath(); g.roundRect(left, y - 16, right - left, 34, 8); g.fill();
    if (v == null) { write('not offered by this browser', left + 20, y + 11, 26, 400, QUIET); return; }
    g.fillStyle = color; g.beginPath(); g.roundRect(left, y - 16, Math.max(12, ((right - left) * v) / most), 34, 8); g.fill();
    write(n(v), W - SIDE, y + 12, 36, 600, INK, 'right');
  });

  const fy = 500 + rows.length * gap + 12;
  const lab = write('Fingerprint', SIDE, fy, 28, 500, SOFT);
  const pw = write(r.print, SIDE + lab + 16, fy, 28, 500, INK, 'left', mono);
  write(r.same ? 'same bytes as Quorum’s own node' : 'differs from Quorum’s node', SIDE + lab + 16 + pw + 18, fy, 28, 400, r.same ? '#1f8a5b' : '#b3261e');

  g.fillStyle = 'rgba(13, 20, 36, 0.12)'; g.fillRect(SIDE, H - 124, W - 2 * SIDE, 2);
  write('quorumchamber.com/seat', SIDE - 2, H - 52, 44, 600, INK);
  write('Made-up weights in a GLM-5.2 expert’s shape. Nothing downloaded.', W - SIDE, H - 58, 24, 400, QUIET, 'right');
}
