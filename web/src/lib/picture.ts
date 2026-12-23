// An answer as a picture to keep: which of the model's seats it called, and how often. Drawn at 1600 × 900.
import { CX, CY, FLOOR_HEX, SEAT_HEX, SEATS } from '@/components/Mark';
import { fold, plain } from './fold';
import { drawRing, orbit } from './ring';
import { spectrumRgba } from './spectrum';

export type Told = { asked: string; said: string; tokens: number; calls: number[]; checked: number; identical: number; machines: number; fingerprint: string };

const LAYERS = 16, EXPERTS = 64, W = 1600, H = 900, LEFT = 930, RIGHT = 1530;
const n = (v: number) => v.toLocaleString('en-US');

export function drawAnswer(c: HTMLCanvasElement, t: Told, face: string, mono: string): void {
  c.width = W; c.height = H;
  const g = c.getContext('2d')!, o = orbit(450, H / 2, 396, LAYERS, EXPERTS), max = Math.max(1, ...t.calls), total = t.calls.reduce((a, b) => a + b, 0);
  const say = (text: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'left') => { g.font = font; g.fillStyle = color; g.textAlign = align; g.fillText(text, x, y); };
  g.fillStyle = '#05070d'; g.fillRect(0, 0, W, H);
  g.textBaseline = 'alphabetic';
  drawRing(g, o, (id, room) => {
    const size = Math.sqrt(t.calls[id] / max);
    return t.calls[id] ? { r: 1.4 + (room - 1.4) * size, color: spectrumRgba((id % EXPERTS) / (EXPERTS - 1), 0.42 + 0.58 * size) } : { r: 1.2, color: 'rgba(146, 164, 190, 0.35)' };
  });
  say(n(total), 450, 462, `500 74px ${face}`, '#edf1f7', 'center');
  say('calls to its experts', 450, 502, `400 24px ${face}`, '#a7b1c0', 'center');

  let y = 118;
  g.font = `500 44px ${face}`;
  for (const l of fold(plain(t.asked), RIGHT - LEFT, 3, (s) => g.measureText(s).width)) { say(l, LEFT, y, `500 44px ${face}`, '#edf1f7'); y += 52; }
  y += 14;
  g.font = `400 26px ${face}`;
  for (const l of fold(plain(t.said), RIGHT - LEFT, 7, (s) => g.measureText(s).width)) { say(l, LEFT, y, `400 26px ${face}`, '#a7b1c0'); y += 38; }

  const used = t.calls.filter((v) => v > 0).length;
  const rows: [string, string, string?][] = [
    ['Tokens written', n(t.tokens)],
    ['Seats that worked on it', `${n(used)} of ${n(t.calls.length)}`],
    ['Checked again', t.identical === t.checked ? `${n(t.checked)}, all identical` : `${n(t.identical)} of ${n(t.checked)} identical`],
    ['Fingerprint', t.fingerprint.slice(0, 16), mono],
  ];
  rows.forEach(([name, value, font], i) => {
    const at = 640 + i * 46;
    g.fillStyle = 'rgba(232, 238, 246, 0.14)'; g.fillRect(LEFT, at - 32, RIGHT - LEFT, 1);
    say(name, LEFT, at, `400 23px ${face}`, '#7b8596');
    say(value, RIGHT, at, `500 23px ${font ?? face}`, '#edf1f7', 'right');
  });
  const hex = (x: number, y: number, r: number, color: string) => {
    g.fillStyle = color; g.beginPath();
    for (let i = 0; i < 6; i++) { const a = (Math.PI / 180) * (30 + 60 * i); g.lineTo(LEFT + (x + r * Math.cos(a)) * 1.7, 826 + (y + r * Math.sin(a)) * 1.7); }
    g.fill();
  };
  for (const p of SEATS) hex(p.x, p.y, SEAT_HEX, p.fill);
  hex(CX, CY, FLOOR_HEX, '#edf1f7');
  say('Quorum', LEFT + 68, 855, `500 30px ${face}`, '#edf1f7');
  say(`OLMoE 7B, an open AI on ${t.machines} machines`, RIGHT, 854, `400 21px ${face}`, '#7b8596', 'right');
}
