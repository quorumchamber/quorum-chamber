// Pictures to keep, drawn at 1600 × 900: an answer as the seats it called, and a holder's seats as their part of the model.
import { READS } from './book';
import { spoken } from './subjects';
import type { Foreseen } from './predictable';
import { CX, CY, FLOOR_HEX, SEAT_HEX, SEATS } from '@/components/Mark';
import { drawFace } from './face';
import { fold, inLayers, plain } from './fold';
import { orbitXY } from './hemi';
import { drawRing, orbit, type Dot } from './ring';
import { round, type Part } from './repo';
import { spectrumRgba } from './spectrum';
import { fillSquare, reach, tint } from './square';

export type Told = { asked: string; said: string; tokens: number; calls: number[]; checked: number; identical: number; machines: number; fingerprint: string; lean?: { name: string; hue: string; seats: number[]; lift: number } | null; /** What seats in the asker's own tab did for it. */ own?: OwnWork | null };

const LAYERS = 16, EXPERTS = 64, W = 1600, H = 900, LEFT = 930, RIGHT = 1530;
const n = (v: number) => v.toLocaleString('en-US');

/** An empty card, and the two things every picture does on it: write a line, and sign the corner. */
function card(c: HTMLCanvasElement, face: string) {
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  const say = (text: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'left') => { g.font = font; g.fillStyle = color; g.textAlign = align; g.fillText(text, x, y); };
  const row = (name: string, value: string, at: number, font = face) => {
    g.fillStyle = 'rgba(232, 238, 246, 0.14)'; g.fillRect(LEFT, at - 32, RIGHT - LEFT, 1);
    say(name, LEFT, at, `400 23px ${face}`, '#7b8596');
    say(value, RIGHT, at, `500 23px ${font}`, '#edf1f7', 'right');
  };
  const sign = (line: string, left = LEFT) => {
    const hex = (x: number, y: number, r: number, color: string) => {
      g.fillStyle = color; g.beginPath();
      for (let i = 0; i < 6; i++) { const a = (Math.PI / 180) * (30 + 60 * i); g.lineTo(left + (x + r * Math.cos(a)) * 1.7, 826 + (y + r * Math.sin(a)) * 1.7); }
      g.fill();
    };
    for (const p of SEATS) hex(p.x, p.y, SEAT_HEX, p.fill);
    hex(CX, CY, FLOOR_HEX, '#edf1f7');
    say('Quorum', left + 68, 855, `500 30px ${face}`, '#edf1f7');
    say(line, RIGHT, 854, `400 21px ${face}`, '#7b8596', 'right');
  };
  g.fillStyle = '#05070d'; g.fillRect(0, 0, W, H);
  g.textBaseline = 'alphabetic';
  return { g, say, row, sign };
}

/** A dot for every seat, bigger when this answer called it more. With a subject, only that subject's seats keep a color. */
function dots(t: Told): Dot {
  const max = Math.max(1, ...t.calls), fans = new Set(t.lean?.seats);
  return (id, room) => {
    const size = Math.sqrt(t.calls[id] / max);
    if (t.lean && t.calls[id]) return fans.has(id) ? { r: 2.4 + (room * 1.25 - 2.4) * size, color: t.lean.hue } : { r: 1.4 + (room - 1.4) * size * 0.8, color: `rgba(146, 164, 190, ${0.22 + 0.3 * size})` };
    return t.calls[id] ? { r: 1.4 + (room - 1.4) * size, color: spectrumRgba((id % EXPERTS) / (EXPERTS - 1), 0.42 + 0.58 * size) } : { r: 1.2, color: 'rgba(146, 164, 190, 0.35)' };
  };
}
const callsOf = (t: Told) => t.calls.reduce((a, b) => a + b, 0);

export function drawAnswer(c: HTMLCanvasElement, t: Told, face: string, mono: string): void {
  const { g, say, row, sign } = card(c, face);
  drawRing(g, orbit(450, H / 2, 396, LAYERS, EXPERTS), dots(t));
  say(n(callsOf(t)), 450, 462, `500 74px ${face}`, '#edf1f7', 'center');
  say('calls to its experts', 450, 502, `400 24px ${face}`, '#a7b1c0', 'center');

  let y = 118;
  g.font = `500 44px ${face}`;
  for (const l of fold(plain(t.asked), RIGHT - LEFT, 3, (s) => g.measureText(s).width)) { say(l, LEFT, y, `500 44px ${face}`, '#edf1f7'); y += 52; }
  y += 14;
  g.font = `400 26px ${face}`;
  for (const l of fold(plain(t.said), RIGHT - LEFT, 7, (s) => g.measureText(s).width)) { say(l, LEFT, y, `400 26px ${face}`, '#a7b1c0'); y += 38; }

  const used = t.calls.filter((v) => v > 0).length;
  const rows: [string, string, string?][] = [
    t.lean ? [`Seats for ${spoken(t.lean.name)}, in color`, `${t.lean.lift.toFixed(1)} times the usual`] : ['Tokens written', n(t.tokens)],
    ['Seats that worked on it', `${n(used)} of ${n(t.calls.length)}`],
    ['Checked again', t.identical === t.checked ? `${n(t.checked)}, all identical` : `${n(t.identical)} of ${n(t.checked)} identical`],
    ['Fingerprint', t.fingerprint.slice(0, 16), mono],
  ];
  rows.forEach(([name, value, font], i) => row(name, value, 640 + i * 46, font));
  sign(`OLMoE 7B, an open AI on ${t.machines} machines`);
}

/** Two answers next to each other: the same experts, and who each question woke. */
export function drawTwo(c: HTMLCanvasElement, two: [Told, Told], face: string): void {
  const { g, say, sign } = card(c, face);
  two.forEach((t, i) => {
    const x = 400 + 800 * i, left = x - 330;
    drawRing(g, orbit(x, 338, 292, LAYERS, EXPERTS), dots(t));
    say(n(callsOf(t)), x, 344, `500 54px ${face}`, '#edf1f7', 'center');
    say('calls to its experts', x, 374, `400 19px ${face}`, '#a7b1c0', 'center');
    g.font = `500 36px ${face}`;
    fold(plain(t.asked), 660, 2, (s) => g.measureText(s).width).forEach((l, k) => say(l, left, 698 + 42 * k, `500 36px ${face}`, '#edf1f7'));
    if (!t.lean) return;
    g.fillStyle = t.lean.hue; g.beginPath(); g.arc(left + 8, 778, 8, 0, Math.PI * 2); g.fill();
    say(`Leaned toward ${spoken(t.lean.name)}, ${t.lean.lift.toFixed(1)}× the usual`, left + 28, 786, `400 24px ${face}`, '#a7b1c0');
  });
  g.fillStyle = 'rgba(232, 238, 246, 0.14)'; g.fillRect(800, 46, 1, 744);
  sign(`OLMoE 7B, an open AI on ${two[1].machines} machines`, 70);
}

/** `paid`: micro USDC the program has sent to the wallet, 0 before the first payout. */
export type Held = { model: string; layers: number; experts: number; seats: number[]; calls: number; paid: number; on?: 'computer' | 'phone' };

/** Micro USDC as people write money, with the smaller digits only when there are any. */
export const money = (micro: number) => `$${(micro / 1e6).toFixed(micro < 1_000_000 && micro % 10_000 ? 4 : 2)}`;

/** A holder's part of the model. It names no wallet, so it can be posted by somebody who would rather not say. */
export function drawSeats(c: HTMLCanvasElement, t: Held, face: string): void {
  const { g, say, row, sign } = card(c, face), all = t.layers * t.experts, mine = new Set(t.seats), count = mine.size;
  drawRing(g, orbit(450, H / 2, 396, t.layers, t.experts), (id, room) => (mine.has(id) ? { r: room * (count > 48 ? 1.12 : 1.6), color: spectrumRgba((id % t.experts) / (t.experts - 1)) } : { r: Math.min(2, room * 0.6), color: 'rgba(146, 164, 190, 0.5)' }));
  say(t.paid ? money(t.paid) : n(count), 450, 466, `500 104px ${face}`, '#edf1f7', 'center');
  say(t.paid ? 'paid in USDC' : count === 1 ? 'seat is mine' : 'seats are mine', 450, 510, `400 26px ${face}`, '#a7b1c0', 'center');
  let y = 156;
  g.font = `500 64px ${face}`;
  for (const l of fold(t.paid ? `My ${t.on ?? 'computer'} got paid to check an AI.` : `My ${t.on ?? 'computer'} runs part of an open AI.`, RIGHT - LEFT, 4, (s) => g.measureText(s).width)) { say(l, LEFT, y, `500 64px ${face}`, '#edf1f7'); y += 72; }
  y += 10;
  g.font = `400 26px ${face}`;
  for (const l of fold(t.paid ? `${t.model} is an open model split into ${n(all)} small experts. I run ${n(count)} of them.` : `${t.model} is split into ${n(all)} small experts. Somebody has to sit down and run each of them.`, RIGHT - LEFT, 4, (s) => g.measureText(s).width)) { say(l, LEFT, y, `400 26px ${face}`, '#a7b1c0'); y += 38; }
  row('My part of the model', `${((count / all) * 100).toFixed(count / all < 0.01 ? 2 : 1)}%`, 640);
  const [name, where] = inLayers(t.seats, t.layers, t.experts);
  row(name, where, 686);
  if (t.calls) row(t.calls === 1 ? 'Call answered' : 'Calls answered', n(t.calls), 732);
  sign('quorumchamber.com/seat');
}

/** One seat of GLM-5.2 that somebody picked: its face, large, and what it is. */
export function drawPicked(c: HTMLCanvasElement, t: { seat: number; layer: number; expert: number; print: string; checked: boolean }, face: string, mono: string): void {
  const { g, say, row, sign } = card(c, face);
  drawFace(g, t.print, 460, 640, 380);
  say('Every seat has its own face: the 256 bits of its fingerprint.', 460, 738, `400 23px ${face}`, '#7b8596', 'center');
  say(`Seat ${n(t.seat)}`, LEFT, 196, `500 104px ${face}`, '#edf1f7');
  let y = 262;
  g.font = `400 30px ${face}`;
  for (const l of fold('of GLM-5.2, an open AI that is too big for any laptop. It is cut into 19,200 seats, and this one is my pick.', RIGHT - LEFT, 4, (s) => g.measureText(s).width)) { say(l, LEFT, y, `400 30px ${face}`, '#a7b1c0'); y += 42; }
  row('Layer', String(t.layer), 520);
  row('Expert', String(t.expert), 566);
  row('Weighs', '20.1 MB', 612);
  row('Fingerprint', t.print.slice(0, 16), 658, mono);
  if (t.checked) row('On Solana', 'it matches', 704);
  sign('quorumchamber.com/atlas');
}

/** `usual`: how often the seat works on a word anyway, as people say it. */
export type Mine = { seat: number; line: string; said: string; calls: number[]; words: number; of: number; usual: string; subject: string | null };

/** Somebody's line about themselves, and the seat the model called for it. */
export function drawWhich(c: HTMLCanvasElement, t: Mine, face: string): void {
  const { g, say, row, sign } = card(c, face), ring = orbit(450, H / 2, 396, LAYERS, EXPERTS), max = Math.max(1, ...t.calls), color = spectrumRgba((t.seat % EXPERTS) / (EXPERTS - 1));
  drawRing(g, ring, (id, room) => { const size = Math.sqrt(t.calls[id] / max); return { r: 1.3 + (room - 1.3) * size * 0.75, color: `rgba(146, 164, 190, ${0.24 + 0.36 * size})` }; });
  const [x, y] = orbitXY(ring, Math.floor(t.seat / EXPERTS), t.seat % EXPERTS), far = Math.hypot(x - ring.cx, y - ring.cy), at = (d: number) => [ring.cx + ((x - ring.cx) * d) / far, ring.cy + ((y - ring.cy) * d) / far] as const;
  g.strokeStyle = color; g.lineWidth = 2; g.beginPath(); g.moveTo(...at(ring.r0 * 0.86)); g.lineTo(x, y); g.stroke();
  g.fillStyle = '#05070d'; g.beginPath(); g.arc(x, y, 25, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.arc(x, y, 24, 0, Math.PI * 2); g.stroke();
  g.fillStyle = color; g.beginPath(); g.arc(x, y, 15, 0, Math.PI * 2); g.fill();
  say(n(t.seat), 450, 474, `500 112px ${face}`, '#edf1f7', 'center');
  say('is my seat', 450, 516, `400 26px ${face}`, '#a7b1c0', 'center');

  let top = 140;
  g.font = `500 52px ${face}`;
  for (const l of fold(plain(t.line), RIGHT - LEFT, 4, (s) => g.measureText(s).width)) { say(l, LEFT, top, `500 52px ${face}`, '#edf1f7'); top += 60; }
  top += 16;
  g.font = `400 28px ${face}`;
  for (const l of fold(plain(t.said), RIGHT - LEFT, 5, (s) => g.measureText(s).width)) { say(l, LEFT, top, `400 28px ${face}`, '#a7b1c0'); top += 40; }
  row('Tokens it worked on', `${t.words} of ${t.of}`, 640);
  row('In answers to other lines', `${t.usual} of tokens`, 686);
  row('Called most for', t.subject ? spoken(t.subject) : 'a bit of everything', 732);
  sign('quorumchamber.com/which');
}

/** Somebody's sentence, in color where the model saw the word coming, with its own guess over the others. */
export function drawPredictable(c: HTMLCanvasElement, t: { words: readonly Foreseen[]; percent: number }, face: string): void {
  const { g, say, sign } = card(c, face), left = 70, wide = RIGHT - left, room = 520;
  const lay = (size: number) => {
    const small = Math.max(22, size * 0.4), gap = size * 0.26, rows: { x: number; w: Foreseen; i: number }[][] = [[]];
    let x = 0;
    t.words.forEach((w, i) => {
      g.font = `500 ${size}px ${face}`;
      const own = g.measureText(plain(w.word)).width;
      g.font = `400 ${small}px ${face}`;
      const full = Math.max(own, w.said ? g.measureText(plain(w.said)).width + small * 0.4 : 0);
      if (x && x + full > wide) { rows.push([]); x = 0; }
      rows.at(-1)!.push({ x, w, i });
      x += full + gap;
    });
    return { small, rows, step: size * 1.62 };
  };
  let size = 104, l = lay(size);
  while (size > 40 && (l.rows.length * l.step > room || l.rows.some((r) => r.length === 1 && t.words.length > 3 && r !== l.rows.at(-1) && size > 70))) l = lay((size -= 4));
  const top = 60 + Math.max(0, (room - l.rows.length * l.step) / 2);
  l.rows.forEach((r, k) => r.forEach(({ x, w, i }) => {
    const y = top + l.step * (k + 0.82);
    say(plain(w.word), left + x, y, `500 ${size}px ${face}`, w.seen ? spectrumRgba(t.words.length < 2 ? 0.5 : i / (t.words.length - 1)) : w.given || w.mark ? '#7b8596' : '#edf1f7');
    if (w.said) say(plain(w.said), left + x + 2, y - size * 0.9, `400 ${l.small}px ${face}`, '#f2b45a');
  }));
  say(`${t.percent}% predictable`, left, 742, `500 92px ${face}`, '#edf1f7');
  say('In color: the AI saw the word coming. In amber: what it expected instead.', left + 4, 790, `400 23px ${face}`, '#a7b1c0');
  sign('quorumchamber.com/predictable', left);
}

/** What the AI was reading while somebody sat in, and for each word the color of the seat that worked on it. `others`: people who were there too. `room`: their seats, with the color of each. */
export type Sat = { seat: number; words: readonly { text: string; color: string | null }[]; worked: number; same: number; others: number; room: ReadonlyMap<number, string> };
/** Words in the colors of the seats that worked on them, large, and the ring they sit in. `seats`: ours, each with its color. */
type Lit = { words: Sat['words']; seats: readonly (readonly [seat: number, hue: string])[]; room: ReadonlyMap<number, string>; head: string; line: string; at: string };
function drawLit(c: HTMLCanvasElement, t: Lit, face: string): void {
  const { g, say, sign } = card(c, face), left = 70, wide = 930, room = 500;
  const lay = (size: number) => {
    const rows: { x: number; text: string; color: string | null }[][] = [[]];
    g.font = `500 ${size}px ${face}`;
    const gap = g.measureText(' ').width;
    let x = 0;
    for (const w of t.words) {
      const own = g.measureText(plain(w.text)).width;
      if (x && x + own > wide) { rows.push([]); x = 0; }
      rows.at(-1)!.push({ x, text: plain(w.text), color: w.color });
      x += own + gap;
    }
    return { rows, step: size * 1.32 };
  };
  let size = 88, l = lay(size);
  while (size > 34 && l.rows.length * l.step > room) l = lay((size -= 2));
  l.rows.forEach((r, k) => r.forEach((w) => say(w.text, left + w.x, 66 + l.step * (k + 0.76), `500 ${size}px ${face}`, w.color ?? 'rgba(206, 224, 255, 0.42)')));

  const ring = orbit(1290, 316, 246, LAYERS, EXPERTS);
  drawRing(g, ring, (id, r) => (t.room.has(id) ? { r: r * 1.5, color: t.room.get(id)! } : { r: Math.max(1, r * 0.42), color: spectrumRgba((id % EXPERTS) / (EXPERTS - 1), t.room.size ? 0.36 : 0.5) }));
  for (const [seat, hue] of t.seats) {
    const [x, y] = orbitXY(ring, Math.floor(seat / EXPERTS), seat % EXPERTS), from = (ring.r0 * 0.92) / Math.hypot(x - ring.cx, y - ring.cy);
    g.strokeStyle = hue; g.lineWidth = 2; g.beginPath(); g.moveTo(ring.cx + (x - ring.cx) * from, ring.cy + (y - ring.cy) * from); g.lineTo(x, y); g.stroke();
    g.fillStyle = '#05070d'; g.beginPath(); g.arc(x, y, 17, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(x, y, 16, 0, Math.PI * 2); g.stroke();
    g.fillStyle = hue; g.beginPath(); g.arc(x, y, 10, 0, Math.PI * 2); g.fill();
  }
  say(n(t.seats.length > 1 ? t.seats.length : t.seats[0][0]), ring.cx, ring.cy + 14, `500 62px ${face}`, '#edf1f7', 'center');
  say(t.seats.length > 1 ? 'seats of mine' : 'my seat', ring.cx, ring.cy + 42, `400 20px ${face}`, '#a7b1c0', 'center');
  say(t.head, left, 684, `500 62px ${face}`, '#edf1f7');
  g.font = `400 25px ${face}`;
  say(fold(t.line, RIGHT - left, 1, (v) => g.measureText(v).width)[0], left + 2, 734, `400 25px ${face}`, '#a7b1c0');
  sign(t.at, left);
}
const right = (did: string, calls: number, same: number) => `${did}${same === calls ? ', every answer right to the byte.' : `, ${n(same)} right to the byte.`}`;

const FEW = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
export function drawSit(c: HTMLCanvasElement, t: Sat, face: string): void {
  drawLit(c, {
    words: t.words, room: t.room, seats: [[t.seat, spectrumRgba((t.seat % EXPERTS) / (EXPERTS - 1), 1)]], at: 'quorumchamber.com/sit',
    head: t.others ? `${FEW[t.others - 1] ?? n(t.others + 1)} of us did the words in color.` : 'My browser did the words in color.',
    line: right(`An open AI was reading ${READS.title}. ${n(t.worked)} of its calls came to me`, t.worked, t.same),
  }, face);
}

/** An answer somebody's own tab worked on. `did` of its `of` words called one of their seats. */
export type OwnWork = { words: Sat['words']; did: number; of: number; /** Calls in the whole answer. */ all: number; calls: number; same: number; seats: readonly (readonly [seat: number, hue: string])[] };
/** Words that fit in a size that can be read on a phone. */
const MOST_WORDS = 64;
export function drawOwn(c: HTMLCanvasElement, asked: string, t: OwnWork, face: string): void {
  const words = t.words.length > MOST_WORDS ? [...t.words.slice(0, MOST_WORDS), { text: '…', color: null }] : t.words, q = plain(asked).replace(/\s+/g, ' ').trim();
  drawLit(c, {
    words, room: new Map(), seats: t.seats, at: 'quorumchamber.com/live', head: t.did === t.of ? 'I asked. My browser worked on every word.' : 'I asked. My browser worked on the words in color.',
    line: right(`“${q.length > 60 ? `${q.slice(0, 58).trimEnd()}…` : q}” My ${t.seats.length > 1 ? 'seats' : 'seat'} did ${n(t.calls)} of the answer’s ${n(t.all)} calls`, t.calls, t.same),
  }, face);
}

/** The 600 experts behind one word, with the one this browser answered for in white. */
export type SixOf = { cells: readonly (string | null)[]; mine: ReadonlySet<number>; at: number; layer: number; expert: number; name: string | null };
export function drawSix(c: HTMLCanvasElement, t: SixOf, face: string): void {
  const { g, say, sign } = card(c, face), left = 70, wide = RIGHT - left, tall = 8, across = t.cells.length / tall, pitch = wide / across, top = 236, high = 30;
  const [said, word] = ['A quorum is the minimum number of ', 'members'];
  say(said, left, 142, `500 66px ${face}`, 'rgba(206, 224, 255, 0.5)');
  g.font = `500 66px ${face}`;
  say(word, left + g.measureText(said).width, 142, `500 66px ${face}`, spectrumRgba(1));
  t.cells.forEach((cell, i) => {
    const l = Math.floor(i / tall), own = t.mine.has(i);
    g.fillStyle = own ? '#ffffff' : cell !== null ? spectrumRgba(l / (across - 1)) : 'rgba(206, 224, 255, 0.1)';
    g.beginPath(); g.roundRect(left + l * pitch, top + (i % tall) * high, pitch - 4, high - 4, 3); g.fill();
  });
  // The one that was just answered gets a frame, so that it can be found on a phone.
  const l = Math.floor(t.at / tall), x = left + l * pitch, y = top + (t.at % tall) * high;
  g.strokeStyle = '#ffffff'; g.lineWidth = 3; g.beginPath(); g.roundRect(x - 6, y - 6, pitch + 8, high + 8, 7); g.stroke();
  const mark = t.name ?? '';
  if (mark) { const right = x > W * 0.8; say(mark, right ? x + pitch : x - 4, top + tall * high + 52, `500 40px ${face}`, '#edf1f7', right ? 'right' : 'left'); }
  say(t.mine.size > 1 ? `My browser did ${n(t.mine.size)} of the 600.` : 'My browser was one of the 600.', left, 640, `500 76px ${face}`, '#edf1f7');
  say(t.mine.size > 1 ? 'GLM-5.2 asked 600 of its experts for one word. The white ones were answered again by me, right to the byte.' : `GLM-5.2 asked 600 of its experts for one word. I answered for expert ${t.expert} of layer ${t.layer}, right to the byte.`, left + 2, 704, `400 27px ${face}`, '#a7b1c0');
  sign('quorumchamber.com/600', left);
}

/** How long somebody's computer took for the experts of one GLM-5.2 word. `secs`: as it is written. */
export function drawPace(c: HTMLCanvasElement, t: { secs: string; thing: string; calls: number }, face: string): void {
  const { g, say, sign } = card(c, face), left = 70, tall = 8, across = t.calls / tall, pitch = (RIGHT - left) / across, top = 560, high = 22;
  say(t.secs, left - 14, 372, `500 380px ${face}`, '#edf1f7');
  g.font = `500 380px ${face}`;
  say('seconds', left + g.measureText(t.secs).width + 14, 372, `500 84px ${face}`, '#a7b1c0');
  say(`for the experts of one GLM-5.2 word, on my ${t.thing}.`, left, 472, `500 48px ${face}`, '#edf1f7');
  for (let i = 0; i < t.calls; i++) {
    const x = Math.floor(i / tall);
    g.fillStyle = spectrumRgba(x / (across - 1)); g.beginPath(); g.roundRect(left + x * pitch, top + (i % tall) * high, pitch - 4, high - 4, 3); g.fill();
  }
  sign('How fast is yours? quorumchamber.com/fast', left);
}

/** An answer of a shared room. `who`: everybody whose browser worked on it, with their color and how many of its words are theirs. */
export type RoomAnswer = { asked: string; by: string; words: Sat['words']; who: readonly { name: string; hue: string; words: number }[] };
export function drawRoom(c: HTMLCanvasElement, t: RoomAnswer, face: string): void {
  const { g, say, sign } = card(c, face), left = 70, wide = RIGHT - left, room = 500, words = t.words.length > MOST_WORDS ? [...t.words.slice(0, MOST_WORDS), { text: '…', color: null }] : t.words;
  g.font = `400 34px ${face}`;
  say(fold(`${t.by}: ${plain(t.asked)}`, wide, 1, (v) => g.measureText(v).width)[0], left, 112, `400 34px ${face}`, '#a7b1c0');
  const lay = (size: number) => {
    const rows: { x: number; text: string; color: string | null }[][] = [[]];
    g.font = `500 ${size}px ${face}`;
    const gap = g.measureText(' ').width;
    let x = 0;
    for (const w of words) {
      const own = g.measureText(plain(w.text)).width;
      if (x && x + own > wide) { rows.push([]); x = 0; }
      rows.at(-1)!.push({ x, text: plain(w.text), color: w.color });
      x += own + gap;
    }
    return { rows, step: size * 1.26 };
  };
  let size = 124, l = lay(size);
  while (size > 40 && (l.rows.length * l.step > room || l.rows.some((r) => { const w = r.at(-1)!; g.font = `500 ${size}px ${face}`; return w.x + g.measureText(w.text).width > wide; }))) l = lay((size -= 2));
  l.rows.forEach((r, k) => r.forEach((w) => say(w.text, left + w.x, 150 + l.step * (k + 0.8), `500 ${size}px ${face}`, w.color ?? '#edf1f7')));
  let x = left;
  for (const p of t.who) {
    const label = `${p.name} ${p.words}`;
    g.font = `500 32px ${face}`;
    const own = g.measureText(label).width + 78;
    if (x + own > wide) break;
    g.fillStyle = p.hue; g.beginPath(); g.roundRect(x, 706, 26, 26, 5); g.fill();
    say(label, x + 38, 731, `500 32px ${face}`, '#edf1f7');
    x += own;
  }
  say(t.who.length > 1 ? 'words each of our browsers worked on' : 'words my browser worked on', left, 772, `400 23px ${face}`, '#7b8596');
  sign('quorumchamber.com/room', left);
}

/** A project next to what GLM-5.2 can read at once. `named`: whether its folders are written on it, which a folder off somebody's own computer never is. */
export type RepoOf = { name: string; parts: Part[]; all: number; exact: boolean; named: boolean };
export function drawRepo(c: HTMLCanvasElement, t: RepoOf, face: string): void {
  const { g, say } = card(c, face), left = 70, wide = 640, size = 780, { big, rest } = reach(t.all), width = (s: string) => g.measureText(s).width;
  fillSquare(g, W - size - 60, 60, size, t.parts, t.all);
  const [name] = [48, 42, 36, 30].map((px) => { g.font = `500 ${px}px ${face}`; return width(t.name) <= wide || px === 30 ? { px, line: fold(t.name, wide, 1, width)[0] ?? t.name } : null; }).filter((x) => x !== null);
  say(name.line, left, 106, `500 ${name.px}px ${face}`, '#a7b1c0');
  let px = 260; do { g.font = `500 ${px}px ${face}`; } while (width(big) > wide && (px -= 10) > 100);
  say(big, left - 12, 338, `500 ${px}px ${face}`, '#edf1f7');
  g.font = `500 46px ${face}`;
  const lines = fold(rest, wide - 60, 2, width); lines.forEach((l, k) => say(l, left, 420 + 54 * k, `500 46px ${face}`, '#edf1f7'));
  const y = 420 + 54 * lines.length + 8;
  say(`${t.exact ? '' : 'About '}${round(t.all, t.exact)} tokens`, left, y, `400 32px ${face}`, '#a7b1c0');
  if (t.named) t.parts.slice(0, 4).forEach((p, i) => {
    const at = y + 62 + 40 * i; g.fillStyle = tint(i, t.parts.length); g.fillRect(left, at - 19, 20, 20);
    g.font = `400 28px ${face}`; say(fold(p.name, 380, 1, width)[0] ?? p.name, left + 38, at, `400 28px ${face}`, '#edf1f7'); say(round(p.tokens, t.exact), left + 560, at, `400 28px ${face}`, '#7b8596', 'right');
  });
  say('quorumchamber.com/repo', left, 836, `600 48px ${face}`, '#edf1f7');
}
