import { corners, FLOOR, litBy, ON_DARK, PLACE, PLACES } from '@/lib/face';
import { spectrumRgba } from '@/lib/spectrum';

const points = (x: number, y: number, size: number) => corners(x * 100, y * 100, size * 100).map((p) => p.map((v) => v.toFixed(2)).join(',')).join(' ');
const PLACED = PLACES.map((p) => ({ on: points(p.x, p.y, PLACE), off: points(p.x, p.y, PLACE * 0.72), hue: spectrumRgba(p.t) })), MIDDLE = points(0, 0, FLOOR);
const NONE = litBy('0'.repeat(64));

/** The fingerprint of a seat as its face. Without one, the empty places. */
export function SeatFace({ print, className, label }: { print: string | null; className?: string; label: string }) {
  const lit = print ? litBy(print) : NONE;
  return (
    <svg viewBox="-104 -104 208 112" className={className} role="img" aria-label={label}>
      {PLACED.map((p, i) => <polygon key={i} points={lit[i] ? p.on : p.off} fill={lit[i] ? p.hue : ON_DARK.dim} />)}
      <polygon points={MIDDLE} fill={ON_DARK.floor} />
    </svg>
  );
}
