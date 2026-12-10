const SPECTRUM = ['#9a6bff', '#5b7cff', '#22b5ec', '#3fe0a4'];
const ROWS: Array<[radius: number, seats: number]> = [[6.2, 5], [10, 8], [13.8, 11]];
const CX = 16;
const CY = 16.2;

function tone(t: number) {
  const x = Math.min(0.9999, Math.max(0, t)) * (SPECTRUM.length - 1);
  const i = Math.floor(x);
  const f = x - i;
  const rgb = (h: string) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
  const a = rgb(SPECTRUM[i]);
  const b = rgb(SPECTRUM[i + 1]);
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(' ')})`;
}

export const SEATS = ROWS.flatMap(([r, n]) =>
  Array.from({ length: n }, (_, k) => {
    const t = k / (n - 1);
    const a = Math.PI * (1 - t);
    return { x: +(CX + r * Math.cos(a)).toFixed(2), y: +(CY - r * Math.sin(a)).toFixed(2), fill: tone(t) };
  }),
);

export function Mark() {
  return (
    <svg viewBox="0 0 32 18" aria-hidden="true">
      {SEATS.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={1.3} fill={p.fill} />)}
      <circle cx={CX} cy={CY} r={1.9} fill="currentColor" />
    </svg>
  );
}
