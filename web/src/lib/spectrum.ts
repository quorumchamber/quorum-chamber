const STOPS: Array<[number, number, number, number]> = [
  [0, 154, 107, 255],
  [0.34, 91, 124, 255],
  [0.67, 34, 181, 236],
  [1, 63, 224, 164],
];

export function spectrum(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t));
  for (let i = 1; i < STOPS.length; i++) {
    const [b, r1, g1, b1] = STOPS[i];
    if (x <= b) {
      const [a, r0, g0, b0] = STOPS[i - 1];
      const k = (x - a) / (b - a);
      return [Math.round(r0 + (r1 - r0) * k), Math.round(g0 + (g1 - g0) * k), Math.round(b0 + (b1 - b0) * k)];
    }
  }
  const [, r, g, b] = STOPS[STOPS.length - 1];
  return [r, g, b];
}

export const spectrumRgba = (t: number, a = 1) => {
  const [r, g, b] = spectrum(t);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
};

export const spectrumHex = (t: number) => {
  const [r, g, b] = spectrum(t);
  return (r << 16) | (g << 8) | b;
};
