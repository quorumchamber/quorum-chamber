// What a caught cheat takes home: every number of the answer they handed in, red where it was wrong.
import type { Lie } from './cheat.worker';
import { HIDDEN } from './trial';

export type Cheated = { lie: Lie; weight?: { at: number; from: number; to: number }; mine: Float32Array; honest: Float32Array; differ: number; units: number; tries: number; caught: number };

const n = (v: number) => v.toLocaleString('en-US');
const ACROSS = 192, W = 1600, SIDE = 64, SAND = '#e3cfa8', INK = '#1d1710', BLUE = '#1b2a8f', RED = '#d81e12';

export const did = ({ lie, weight }: Pick<Cheated, 'lie' | 'weight'>): string =>
  lie === 'bits' ? 'I squeezed the weights to half their size and hoped nobody would look.'
    : lie === 'round' ? 'I skipped the rounding halfway through the work.'
      : lie === 'nudge' ? 'I changed the last digit of 1 of the 6,144 numbers I sent.'
        : `I changed 1 weight of 37,748,736${weight ? `, from ${weight.from} to ${weight.to}` : ''}${lie === 'forge' ? ', and forged the proof' : ''}.`;

export const said = ({ tries, caught }: Pick<Cheated, 'tries' | 'caught'>): [string, string] =>
  tries > 1 && caught === tries ? [`Solana program ${n(tries)}.`, 'Me 0.'] : ['I lied to a Solana program.', 'It caught me.'];

export function drawCheat(c: HTMLCanvasElement, told: Cheated, face: string) {
  const g = c.getContext('2d')!, { mine, honest, differ } = told, a = new Int32Array(mine.buffer), b = new Int32Array(honest.buffer), top = mine.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const cell = (W - 2 * SIDE) / ACROSS, y0 = 424;
  const write = (text: string, x: number, y: number, size: number, weight: number, color: string, right = false) => {
    g.font = `${weight} ${size}px ${face}`; g.letterSpacing = `${-0.035 * size}px`; g.textAlign = right ? 'right' : 'left'; g.fillStyle = color; g.fillText(text, x, y);
  };
  g.globalAlpha = 1; g.fillStyle = SAND; g.fillRect(0, 0, c.width, c.height);
  const [first, second] = said(told);
  write(first, SIDE - 6, 150, 116, 600, INK); write(second, SIDE - 6, 270, 116, 600, RED);
  write(did(told), SIDE, 354, 44, 500, INK);
  const spots: [number, number][] = [];
  mine.forEach((v, i) => {
    const wrong = a[i] !== b[i], x = SIDE + (i % ACROSS) * cell, y = y0 + Math.floor(i / ACROSS) * cell;
    if (wrong) spots.push([x + cell / 2, y + cell / 2]);
    g.globalAlpha = wrong ? 1 : 0.14 + 0.6 * Math.min(1, (Math.abs(v) / top) * 1.7); g.fillStyle = wrong ? RED : BLUE; g.fillRect(x, y, cell - 1.4, cell - 1.4);
  });
  g.globalAlpha = 1;
  // One red square among thousands is easy to miss.
  if (differ < 9) for (const [x, y] of spots) { g.strokeStyle = RED; g.lineWidth = 6; g.beginPath(); g.arc(x, y, 30, 0, 2 * Math.PI); g.stroke(); }
  const wrong = differ === HIDDEN ? 'Every one of my 6,144 numbers was wrong.' : differ ? `${n(differ)} of my 6,144 numbers ${differ === 1 ? 'was' : 'were'} wrong.` : 'My answer came out right anyway. It noticed the weight.';
  write(`${wrong} It needed ${n(told.units)} compute units.`, SIDE, y0 + 32 * cell + 60, 38, 500, INK);
  write('quorumchamber.com/cheat', SIDE - 3, 846, 68, 600, INK);
  write('An expert the size of GLM-5.2’s, with test weights.', W - SIDE, 808, 28, 500, INK, true); write('The program ran in my browser.', W - SIDE, 844, 28, 500, INK, true);
}
