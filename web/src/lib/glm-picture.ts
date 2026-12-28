// What a visitor of /word/ takes home after their browser folded GLM-5.2's 19,200 seat prints into the number on Solana.
export type Folded = { root: string; hashes: number; ms: number; slot: number };

const n = (v: number) => v.toLocaleString('en-US');
const W = 1600, SIDE = 72, VOID = '#05080e', TEXT = '#edf1f7', TEXT2 = '#a7b1c0', TEXT3 = '#7b8596', OK = '#3fe0a4', LINE = 'rgba(206, 224, 255, 0.14)';

export const glmSays = (f: Folded) => `${n(f.hashes)} hashes in ${n(Math.max(1, Math.round(f.ms)))} ms, the same number Solana had at slot ${n(f.slot)}.`;

export function drawGlm(c: HTMLCanvasElement, f: Folded, face: string, mono: string) {
  const g = c.getContext('2d')!;
  const write = (text: string, x: number, y: number, size: number, weight: number, color: string, font = face, right = false, track = -0.03) => {
    g.font = `${weight} ${size}px ${font}`; g.letterSpacing = `${track * size}px`; g.textAlign = right ? 'right' : 'left'; g.fillStyle = color; g.fillText(text, x, y);
  };
  g.fillStyle = VOID; g.fillRect(0, 0, c.width, c.height);
  const room = W - 2 * SIDE, first = 'My browser folded all 19,200 seats of GLM-5.2.', second = 'It got the number written on Solana.';
  let head = 72;
  for (; head > 40; head -= 2) { g.font = `600 ${head}px ${face}`; g.letterSpacing = `${-0.03 * head}px`; if (g.measureText(first).width <= room) break; }
  write(first, SIDE - 4, 132, head, 600, TEXT);
  write(second, SIDE - 4, 132 + head * 1.18, head, 600, OK);

  // The number itself, as big as two rows of four let it be.
  const parts = f.root.match(/.{8}/g) ?? [], col = room / 4;
  g.font = `500 100px ${mono}`; g.letterSpacing = '0px';
  const size = Math.min(96, Math.floor((100 * (col - 40)) / g.measureText('00000000').width));
  parts.forEach((p, i) => write(p, SIDE + (i % 4) * col, 400 + Math.floor(i / 4) * (size * 1.3), size, 500, TEXT, mono, false, 0));

  g.fillStyle = LINE; g.fillRect(SIDE, 600, W - 2 * SIDE, 2);
  write(glmSays(f), SIDE, 664, 32, 500, TEXT2);
  write('quorumchamber.com/word', SIDE - 3, 836, 68, 600, TEXT);
  write('386 GB of open weights, cut into seats.', W - SIDE, 800, 28, 500, TEXT2, face, true);
  write('Listed and closed. Nothing answers for it yet.', W - SIDE, 838, 28, 500, TEXT3, face, true);
}
