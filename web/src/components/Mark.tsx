const SPECTRUM = ['#9a6bff', '#5b7cff', '#22b5ec', '#3fe0a4'];
const ROWS: Array<[radius: number, seats: number]> = [[6.2, 5], [10, 8], [13.8, 11]];
export const CX = 16;
export const CY = 15.8;
export const SEAT_HEX = 1.4;
export const FLOOR_HEX = 2.2;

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

export function hexPoints(x: number, y: number, s: number) {
  return Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 180) * (30 + 60 * i);
    return `${(x + s * Math.cos(a)).toFixed(2)},${(y + s * Math.sin(a)).toFixed(2)}`;
  }).join(' ');
}

export function Mark() {
  return (
    <svg viewBox="0 0 32 18" aria-hidden="true">
      {SEATS.map((p, i) => <polygon key={i} points={hexPoints(p.x, p.y, SEAT_HEX)} fill={p.fill} />)}
      <polygon points={hexPoints(CX, CY, FLOOR_HEX)} fill="currentColor" />
    </svg>
  );
}
