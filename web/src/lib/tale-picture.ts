// What a visitor of /tale/ takes home: the tale the program wrote them, with the seed that tells it again.
export type Told = { opening: string; text: string; transactions: number; most: number; seed: string };

const n = (v: number) => v.toLocaleString('en-US');
const W = 1600, SIDE = 72, PAPER = '#efe4cf', INK = '#211a33', SOFT = '#7d7088', VIOLET = '#5a2fb0';

/** The tale cut into lines of words, each word knowing whether it was the visitor's opening. */
function lay(g: CanvasRenderingContext2D, told: Told, width: number): { text: string; mine: boolean }[][] {
  const words: { text: string; mine: boolean }[] = [];
  const add = (part: string, mine: boolean) => part.split(/(\s+)/).filter(Boolean).forEach((w) => { if (!/^\s+$/.test(w)) words.push({ text: w, mine }); });
  add(told.text.slice(0, told.opening.length), true);
  add(told.text.slice(told.opening.length), false);
  const lines: { text: string; mine: boolean }[][] = [[]];
  let at = 0;
  for (const w of words) {
    const wide = g.measureText(`${lines.at(-1)!.length ? ' ' : ''}${w.text}`).width;
    if (at + wide > width && lines.at(-1)!.length) { lines.push([]); at = g.measureText(w.text).width; } else at += wide;
    lines.at(-1)!.push(w);
  }
  return lines;
}

export function drawTale(c: HTMLCanvasElement, told: Told, face: string) {
  const g = c.getContext('2d')!;
  const write = (text: string, x: number, y: number, size: number, weight: number, color: string, right = false) => {
    g.font = `${weight} ${size}px ${face}`; g.letterSpacing = `${-0.03 * size}px`; g.textAlign = right ? 'right' : 'left'; g.fillStyle = color; g.fillText(text, x, y);
  };
  g.fillStyle = PAPER; g.fillRect(0, 0, c.width, c.height);
  write('A Solana program wrote me a tale.', SIDE - 4, 136, 76, 600, INK);

  // As big as the tale lets it be, inside the page.
  const top = 196, room = 470, width = W - 2 * SIDE;
  let size = 64, lines: ReturnType<typeof lay> = [];
  for (; size >= 26; size -= 2) {
    g.font = `400 ${size}px ${face}`; g.letterSpacing = `${-0.012 * size}px`;
    lines = lay(g, told, width);
    if (lines.length * size * 1.34 <= room) break;
  }
  g.textAlign = 'left';
  lines.forEach((line, i) => {
    let x = SIDE;
    const y = top + size + i * size * 1.34;
    line.forEach((w, k) => {
      const t = `${k ? ' ' : ''}${w.text}`;
      g.fillStyle = w.mine ? SOFT : INK; g.fillText(t, x, y);
      x += g.measureText(t).width;
    });
  });

  g.fillStyle = VIOLET; g.fillRect(SIDE, 712, 120, 6);
  write('quorumchamber.com/tale', SIDE - 3, 836, 68, 600, INK);
  write(`${n(told.transactions)} transactions, the most ${n(told.most)} compute units`, W - SIDE, 770, 28, 500, INK, true);
  write(`Seed ${told.seed.slice(0, 8)}: the same seed tells the same tale.`, W - SIDE, 806, 28, 500, INK, true);
  write('A small model. The program ran in my browser.', W - SIDE, 842, 28, 500, SOFT, true);
}
