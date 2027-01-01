// What a visitor of /glm-4-7-flash/ takes home: their question, and every one of GLM-4.7-Flash's 2,944 seats that answered it.
import { spectrum } from './spectrum.ts';

export type FlashShot = { question: string; hits: ArrayLike<number>; words: number; calls: number; rate: number | null };

const LAYERS = 46, PER = 64, SEATS = LAYERS * PER;
const n = (v: number) => v.toLocaleString('en-US');
const W = 1600, SIDE = 72, VOID = '#05080e', TEXT = '#edf1f7', TEXT2 = '#a7b1c0', TEXT3 = '#7b8596', IDLE = 'rgba(206, 224, 255, 0.07)';

/** How many different seats the answer called. */
export const litSeats = (hits: ArrayLike<number>) => { let k = 0; for (let i = 0; i < Math.min(hits.length, SEATS); i++) if (hits[i] > 0) k++; return k; };

/** How strongly a seat shows, 0 for one the answer never called, 1 for the seat it called most. */
export function glow(hits: ArrayLike<number>): number[] {
  let most = 0;
  for (let i = 0; i < SEATS; i++) most = Math.max(most, hits[i] ?? 0);
  return Array.from({ length: SEATS }, (_, i) => ((hits[i] ?? 0) > 0 ? Math.sqrt((hits[i] ?? 0) / most) : 0));
}

/** The line that goes with the picture when it is posted. */
export const flashSays = (f: FlashShot) => `I asked GLM-4.7-Flash a question. It used ${n(litSeats(f.hits))} of its ${n(SEATS)} seats to answer.`;

/** A question cut into lines that fit, with an ellipsis on the last one if it runs over. */
export function fitLines(text: string, fits: (line: string) => boolean, most: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean), lines: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (fits(next) || !line) { line = next; continue; }
    lines.push(line); line = w;
    if (lines.length === most) break;
  }
  if (lines.length < most && line) lines.push(line);
  else if (line && lines.length === most) {
    let last = lines[most - 1];
    while (last && !fits(`${last}…`)) last = last.slice(0, last.lastIndexOf(' ') > 0 ? last.lastIndexOf(' ') : last.length - 1);
    lines[most - 1] = `${last}…`;
  }
  return lines;
}

export function drawFlash(c: HTMLCanvasElement, f: FlashShot, face: string, mono: string) {
  const g = c.getContext('2d')!;
  const write = (text: string, x: number, y: number, size: number, weight: number, color: string, font = face, right = false, track = -0.02) => {
    g.font = `${weight} ${size}px ${font}`; g.letterSpacing = `${track * size}px`; g.textAlign = right ? 'right' : 'left'; g.fillStyle = color; g.fillText(text, x, y);
  };
  g.fillStyle = VOID; g.fillRect(0, 0, c.width, c.height);

  // The board: one row for each of the 46 layers that carry experts, the 64 experts of that layer across.
  const left = 760, top = 72, cell = (W - SIDE - left) / PER, strength = glow(f.hits);
  for (let seat = 0; seat < SEATS; seat++) {
    const row = Math.floor(seat / PER), col = seat % PER, x = left + col * cell, y = top + row * cell, v = strength[seat];
    if (v > 0) { const [r, gg, b] = spectrum(col / (PER - 1)); g.fillStyle = `rgba(${r}, ${gg}, ${b}, ${(0.28 + 0.72 * v).toFixed(3)})`; g.fillRect(x + 0.75, y + 0.75, cell - 1.5, cell - 1.5); }
    else { g.fillStyle = IDLE; g.fillRect(x + 1.5, y + 1.5, cell - 3, cell - 3); }
  }
  write(`${LAYERS} layers down, ${PER} experts across`, left, top + LAYERS * cell + 44, 24, 500, TEXT3);

  write('I asked GLM-4.7-Flash', SIDE, 128, 30, 500, TEXT2);
  g.font = `600 50px ${face}`; g.letterSpacing = `${-0.025 * 50}px`;
  const lines = fitLines(`“${f.question.trim()}”`, (l) => g.measureText(l).width <= left - SIDE - 56, 4);
  lines.forEach((l, i) => write(l, SIDE - 3, 204 + i * 60, 50, 600, TEXT, face, false, -0.025));

  write(n(litSeats(f.hits)), SIDE - 4, 560, 112, 600, TEXT, face, false, -0.04);
  write(`of its ${n(SEATS)} seats did the work`, SIDE, 606, 30, 500, TEXT2);
  write(`${n(f.calls)} seat calls · ${n(f.words)} words${f.rate ? ` · ${f.rate.toFixed(1)} a second` : ''}`, SIDE, 650, 23, 500, TEXT3, mono, false, 0);

  write('quorumchamber.com/glm-4-7-flash', SIDE - 3, 836, 52, 600, TEXT);
  write('An open GLM model, cut into seats.', W - SIDE, 800, 26, 500, TEXT2, face, true);
  write('One Quorum server works them all today.', W - SIDE, 838, 26, 500, TEXT3, face, true);
}
