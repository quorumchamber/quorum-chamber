'use client';

import { useEffect, useRef } from 'react';
import { brand } from '@/lib/brand';
import { lastWordRoute } from '@/lib/firstWord';
import { modelsPath, percent } from '@/lib/fits';
import { ROOMS, roomFits, SHELF, sampleWord, shelve, type Room } from '@/lib/openModels';
import { step } from '@/lib/step';
import { MemoryPick, useMemory } from './MemoryPick';
import { Words } from './Words';
import s from './OpenModels.module.css';

const OURS = 'zai-org/GLM-5.2';
const LIVE: Room = { id: 'allenai/OLMoE-1B-7B-0125-Instruct', name: 'OLMoE 7B', rows: 16, per: 64, topK: 8, seats: 1024, opened: '', params: 0 };
const SPECTRUM = [[154, 107, 255], [91, 124, 255], [34, 181, 236], [63, 224, 164]];
const SHELVES = shelve(ROOMS);
const n = (x: number) => x.toLocaleString('en-US');

function hue(t: number, dim: number) {
  const p = Math.min(0.9999, Math.max(0, t)) * 3, i = Math.floor(p), f = p - i;
  return `rgb(${SPECTRUM[i].map((c, k) => Math.round((c + (SPECTRUM[i + 1][k] - c) * f) * dim)).join(' ')})`;
}

/** One dot for every expert: a row for each layer, as wide as the layer has experts. Every room is drawn to the same scale. With a share, that much of the room is colored in, and without one the experts of a single word light up. */
function Dots({ room, tone, share }: { room: Room; tone: 'plain' | 'ours' | 'live'; share: number | null }) {
  const ref = useRef<HTMLCanvasElement>(null), shown = useRef<number | null>(null);
  useEffect(() => {
    const el = ref.current!;
    let frame = 0;
    const draw = () => {
      // Drawn larger than shown where the screen has the pixels, then smoothed down, so the gaps between dots stay even.
      const px = (el.clientWidth * devicePixelRatio) / room.per, cell = px < 1.6 ? 1 : Math.ceil(px * 1.5), dot = cell > 1 ? cell - 1 : 1;
      el.style.imageRendering = cell > 1 ? 'auto' : 'pixelated';
      el.width = cell * room.per; el.height = cell * room.rows;
      const g = el.getContext('2d')!, dim = cell > 1 ? 0.82 : 0.62, rest = cell > 1 ? '#2a3b50' : '#1b2838', part = shown.current;
      const mine = part === null ? 0 : Math.max(1, Math.round(part * room.seats)), cols = Math.floor(mine / room.rows), color = tone !== 'plain' && part === null;
      // Whole columns of color first, then the gaps cut out of them all at once: 82,432 dots is too many to draw one by one while the share moves.
      g.fillStyle = rest; g.fillRect(0, 0, el.width, el.height);
      for (let e = 0; e < (color ? room.per : cols); e++) {
        g.fillStyle = color ? hue(tone === 'live' ? 1 : e / (room.per - 1), dim) : hue(e / Math.max(1, cols - 1), 1);
        g.fillRect(e * cell, 0, cell, el.height);
      }
      if (mine > cols * room.rows) { g.fillStyle = hue(cols ? 1 : 0, 1); g.fillRect(cols * cell, 0, cell, (mine - cols * room.rows) * cell); }
      const tile = document.createElement('canvas'); tile.width = tile.height = cell;
      tile.getContext('2d')!.fillRect(0, 0, dot, dot);
      g.globalCompositeOperation = 'destination-in'; g.fillStyle = g.createPattern(tile, 'repeat')!; g.fillRect(0, 0, el.width, el.height);
      g.globalCompositeOperation = 'source-over';
      if (part !== null) return;
      g.fillStyle = tone === 'plain' ? '#c6d3e3' : '#fff';
      ((tone === 'ours' && lastWordRoute()) || sampleWord(room)).forEach((seats, l) => seats.forEach((e) => g.fillRect(e * cell, l * cell, cell, cell)));
    };
    const from = shown.current ?? 0, calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (share === null || share === shown.current || calm) shown.current = share;
    else {
      const began = performance.now();
      const move = (now: number) => {
        const t = Math.min(1, Math.max(0, now - began) / 520);
        shown.current = t < 1 ? from + (share - from) * (1 - (1 - t) ** 3) : share;
        draw();
        if (t < 1) frame = requestAnimationFrame(move);
      };
      frame = requestAnimationFrame(move);
    }
    const watch = new ResizeObserver(draw);
    watch.observe(el);
    return () => { cancelAnimationFrame(frame); watch.disconnect(); };
  }, [room, tone, share]);
  return <canvas ref={ref} style={{ aspectRatio: `${room.per} / ${room.rows}` }} aria-hidden="true" />;
}

function Plan({ room, tone = 'plain', gb = null }: { room: Room; tone?: 'plain' | 'ours' | 'live'; gb?: number | null }) {
  const fit = gb ? roomFits(room, gb) : null;
  return (
    <figure className={`${s.room} ${s[tone]} ${fit?.alone ? s.whole : ''}`} style={{ ['--per' as string]: room.per }}>
      <Dots room={room} tone={tone} share={fit && fit.share} />
      <figcaption>
        <a href={`https://huggingface.co/${room.id}`} target="_blank" rel="noopener noreferrer">{room.name}</a>
        {fit
          ? fit.alone ? <b>All of it fits</b> : <span><span className="nw"><b className="num">{percent(fit.share)}</b> fits,</span> <span className="nw num">{n(fit.computers)} like yours</span></span>
          : <span><span className="nw"><b className="num">{n(room.seats)}</b> experts,</span> <span className="nw num">{n(room.rows * room.topK)} a word</span></span>}
      </figcaption>
    </figure>
  );
}

const named = (find: string) => ROOMS.find((r) => r.id.endsWith(find))!;
const TOLD = [named('/GLM-5.2'), named('/Laguna-S-2.1'), named('/Kimi-K3')];

function result(gb: number) {
  const whole = ROOMS.filter((r) => roomFits(r, gb).alone), others = ROOMS.length - whole.length;
  const says = whole.length
    ? `${whole.length > 1 ? `${whole.length} of them fit` : `${whole[0].name} fits`} whole. A piece of ${others > 1 ? `each of the other ${others}` : 'the last one'} fits too.`
    : `A piece of all ${ROOMS.length} fits, though none of them whole.`;
  const parts = TOLD.map((r) => { const f = roomFits(r, gb); return `${f.alone ? 'all' : percent(f.share)} of ${r.name}`; });
  const post = `My computer holds a piece of every big open model of 2026.\n\nWith ${gb} GB of memory that's ${parts[0]}, ${parts[1]} and ${parts[2]}. How much fits on yours?`;
  return { says, post };
}

/** The rooms with their heading. A page that starts on an amount of memory asks about it in the title; the other one keeps its own. */
export function OpenModels({ start = null }: { start?: number | null }) {
  const [gb, choose] = useMemory<number | null>(start, modelsPath);
  const told = gb ? result(gb) : null, glm = gb ? roomFits(named('/GLM-5.2'), gb) : null;
  const title = start && gb && glm ? [`What fits on ${gb} GB?`, `${glm.alone ? 'All' : percent(glm.share)} of GLM-5.2.`] : [`${ROOMS.length} big open models this year.`, `All ${ROOMS.length} are made of experts.`];
  return (
    <>
      <header className={s.head}>
        <h1 className="display" data-r=""><Words>{title[0]}</Words><br /><span className="lit"><Words>{title[1]}</Words></span></h1>
        <p className="lede">{gb
          ? `Every dot is one expert, a small network inside the model. The colored ones are what ${gb} GB of memory has room for, and the rest can sit on somebody else’s computer. At Quorum, one expert is one seat.`
          : 'Every dot is one expert, a small network inside the model. The bright ones are what a single word wakes, and the rest sleep. That is why one model can sit on many computers. At Quorum, one expert is one seat.'}</p>
      </header>
      <div className={s.pick}>
        <MemoryPick legend="How much of each fits on your computer? Pick its memory" gb={gb} choose={choose} />
        <div className={s.told} aria-live="polite">
          {told && (
            <>
              <p>{told.says}</p>
              <div className={s.acts}>
                <a className="btn btn-ghost" href={`https://x.com/intent/post?text=${encodeURIComponent(told.post)}&url=${encodeURIComponent(`${brand.site}${modelsPath(gb)}`)}`} target="_blank" rel="noopener noreferrer" onClick={() => step('post')}>Post my result</a>
                <button type="button" onClick={() => choose(null)}>Back to a single word</button>
              </div>
              <small>Worked out from GLM-5.2, the one we packed to 4 bits ourselves, as if all of the memory were free. &ldquo;Like yours&rdquo; is how many computers with {gb} GB would hold the whole model.</small>
            </>
          )}
        </div>
      </div>
      <div className={s.plans} style={{ ['--shelf' as string]: SHELF }} role="group" aria-label={`${ROOMS.length} open models, each drawn as one dot for every expert`}>
        {SHELVES.map((row) => (
          <div key={row[0].id} className={s.shelf}>
            {row.map((r) => <Plan key={r.id} room={r} tone={r.id === OURS ? 'ours' : 'plain'} gb={gb} />)}
          </div>
        ))}
        <div className={s.now}>
          <Plan room={LIVE} tone="live" />
          <p>This one is open today. Same scale: 1,024 seats on six of our machines, and holders take them in a browser tab.</p>
        </div>
      </div>
    </>
  );
}
