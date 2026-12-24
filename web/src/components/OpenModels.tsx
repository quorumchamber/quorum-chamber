'use client';

import { useEffect, useRef } from 'react';
import { lastWordRoute } from '@/lib/firstWord';
import { ROOMS, SHELF, sampleWord, shelve, type Room } from '@/lib/openModels';
import s from './OpenModels.module.css';

const OURS = 'zai-org/GLM-5.2';
const LIVE: Room = { id: 'allenai/OLMoE-1B-7B-0125-Instruct', name: 'OLMoE 7B', rows: 16, per: 64, topK: 8, seats: 1024, opened: '' };
const SPECTRUM = [[154, 107, 255], [91, 124, 255], [34, 181, 236], [63, 224, 164]];
const SHELVES = shelve(ROOMS);
const n = (x: number) => x.toLocaleString('en-US');

function hue(t: number, dim: number) {
  const p = Math.min(0.9999, Math.max(0, t)) * 3, i = Math.floor(p), f = p - i;
  return `rgb(${SPECTRUM[i].map((c, k) => Math.round((c + (SPECTRUM[i + 1][k] - c) * f) * dim)).join(' ')})`;
}

/** One dot for every expert: a row for each layer, as wide as the layer has experts. Every room is drawn to the same scale. */
function Dots({ room, tone }: { room: Room; tone: 'plain' | 'ours' | 'live' }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const draw = () => {
      // Drawn larger than shown where the screen has the pixels, then smoothed down, so the gaps between dots stay even.
      const px = (el.clientWidth * devicePixelRatio) / room.per, cell = px < 1.6 ? 1 : Math.ceil(px * 1.5), dot = cell > 1 ? cell - 1 : 1;
      el.style.imageRendering = cell > 1 ? 'auto' : 'pixelated';
      el.width = cell * room.per; el.height = cell * room.rows;
      const g = el.getContext('2d')!;
      const at = (l: number, e: number, size = dot) => g.fillRect(e * cell, l * cell, size, size);
      const dim = cell > 1 ? 0.82 : 0.62;
      if (tone === 'plain') {
        const tile = document.createElement('canvas'); tile.width = tile.height = cell;
        const t = tile.getContext('2d')!; t.fillStyle = cell > 1 ? '#2a3b50' : '#1b2838'; t.fillRect(0, 0, dot, dot);
        g.fillStyle = g.createPattern(tile, 'repeat')!; g.fillRect(0, 0, el.width, el.height);
      } else {
        for (let e = 0; e < room.per; e++) {
          g.fillStyle = hue(tone === 'live' ? 1 : e / (room.per - 1), dim);
          for (let l = 0; l < room.rows; l++) at(l, e);
        }
      }
      g.fillStyle = tone === 'plain' ? '#c6d3e3' : '#fff';
      ((tone === 'ours' && lastWordRoute()) || sampleWord(room)).forEach((seats, l) => seats.forEach((e) => at(l, e, cell)));
    };
    const watch = new ResizeObserver(draw);
    watch.observe(el);
    return () => watch.disconnect();
  }, [room, tone]);
  return <canvas ref={ref} style={{ aspectRatio: `${room.per} / ${room.rows}` }} aria-hidden="true" />;
}

function Plan({ room, tone = 'plain' }: { room: Room; tone?: 'plain' | 'ours' | 'live' }) {
  return (
    <figure className={`${s.room} ${s[tone]}`} style={{ ['--per' as string]: room.per }}>
      <Dots room={room} tone={tone} />
      <figcaption>
        <a href={`https://huggingface.co/${room.id}`} target="_blank" rel="noopener noreferrer">{room.name}</a>
        <span><span className="nw"><b className="num">{n(room.seats)}</b> experts,</span> <span className="nw num">{n(room.rows * room.topK)} a word</span></span>
      </figcaption>
    </figure>
  );
}

export function OpenModels() {
  return (
    <div className={s.plans} style={{ ['--shelf' as string]: SHELF }} role="group" aria-label={`${ROOMS.length} open models, each drawn as one dot for every expert`}>
      {SHELVES.map((row) => (
        <div key={row[0].id} className={s.shelf}>
          {row.map((r) => <Plan key={r.id} room={r} tone={r.id === OURS ? 'ours' : 'plain'} />)}
        </div>
      ))}
      <div className={s.now}>
        <Plan room={LIVE} tone="live" />
        <p>This one is open today. Same scale: 1,024 seats on six of our machines, and holders take them in a browser tab.</p>
      </div>
    </div>
  );
}
