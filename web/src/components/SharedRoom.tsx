'use client';
// A conversation several people share by a link. The floor writes the answers (node/src/real/rooms.ts); this page shows them to
// everybody at once and works on them with the seat it holds.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type FormEvent } from 'react';
import { Came } from '@/components/Came';
import { Footer } from '@/components/Footer';
import { Nav } from '@/components/Nav';
import { Picture } from '@/components/Picture';
import SAMPLE from '@/data/room.json';
import type { MoeSeats } from '@/lib/moe';
import { colorOf, lined, linkTo, next, NOWHERE, roomIn, secret, shares, stay, tally, tell, wordsOf, type Person, type Turn, type Work } from '@/lib/room';
import { drawRoom } from '@/lib/picture';
import { work } from '@/lib/sit';
import { step } from '@/lib/step';
import s from './SharedRoom.module.css';

const LONGEST = 400, EACH_MS = 250;
/** Seats a small room is asked to bring together, and how fast the first one has to come for a computer to fetch its second by itself. */
const ENOUGH = 4, QUICK_MS = 8_000;
const FIRST = ['Which one of us would survive a zombie attack?', 'Give our group chat a name and say why.', 'Who should drive on our road trip?'];
const kept = (k: string) => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } };
const keep = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* A private window may not keep anything. */ } };
/** A word only this tab knows, the same after it is loaded again. */
function myKey(room: string): string {
  const k = `quorum.room.${room}`;
  try { const had = sessionStorage.getItem(k); if (had) return had; const v = secret(24); sessionStorage.setItem(k, v); return v; } catch { return secret(24); }
}
const words = (n: number) => `${n} ${n === 1 ? 'word' : 'words'}`;

/** One question and its answer. Every word that somebody's browser worked on has their color. */
function Said({ turn, people, onKeep }: { turn: Turn; people: readonly Person[]; onKeep?: (t: Turn) => void }) {
  const { by, words: all, of } = shares(turn), going = turn.state === 'line' || turn.state === 'writing', got = [...of].sort((a, b) => b[1] - a[1]), sum = got.reduce((n, [, c]) => n + c, 0);
  const name = (id: number) => people.find((p) => p.id === id)?.name ?? 'Somebody who left';
  return (
    <li className={s.turn}>
      <p className={s.asked}><b style={{ color: colorOf(turn.by) }}>{turn.name}</b>{turn.text}</p>
      {turn.said.length > 0 && (
        <p className={s.answer} data-going={going || undefined}>
          {turn.said.map((t, i) => <span key={i} style={by[i] === null ? undefined : { color: colorOf(by[i]!) }} data-lined={(by[i] !== null && lined(by[i]!)) || undefined}>{t}</span>)}
        </p>
      )}
      {turn.state === 'line' && <p className={s.note}>{turn.position ? `Number ${turn.position} in line` : 'Reading the question'}</p>}
      {turn.state === 'stopped' && <p className={s.note} role="status">{turn.note.charAt(0).toUpperCase() + turn.note.slice(1)}</p>}
      {turn.state === 'done' && sum > 0 && (
        <div className={s.shares}>
          <span className={s.bar} aria-hidden="true">{got.map(([id, n]) => <i key={id} style={{ flexGrow: n, background: colorOf(id) }} />)}{all > sum && <i style={{ flexGrow: all - sum }} />}</span>
          <span>{got.map(([id, n]) => `${name(id)} ${n}`).join(', ')} of {words(all)}</span>
          {onKeep && <button type="button" onClick={() => onKeep(turn)}>Picture</button>}
        </div>
      )}
    </li>
  );
}

/** One answer as a picture, in a window over the room. */
function Keep({ turn, people, onClose }: { turn: Turn; people: readonly Person[]; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null), [shown] = useState(turn);
  const who = [...shares(shown).of].sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ name: people.find((p) => p.id === id)?.name ?? 'Somebody', hue: colorOf(id), words: n }));
  const draw = useCallback((c: HTMLCanvasElement, face: string) => drawRoom(c, { asked: shown.text, by: shown.name, words: wordsOf(shown).map((w) => ({ text: w.text, color: w.by === null ? null : colorOf(w.by) })), who }, face),
    // What it shows is fixed when the window opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown]);
  useEffect(() => box.current?.showModal(), []);
  return (
    <dialog ref={box} className={s.keep} onClose={onClose} onClick={(e) => { if (e.target === box.current) box.current.close(); }}>
      <Picture draw={draw} className={s.picture} name={`quorum-room-${shown.id}.png`} url="https://quorumchamber.com/room/" title="Keep this answer" label={`The answer to “${shown.text}” in large words, in the colors of ${who.map((w) => w.name).join(', ')}.`}
        text={`We asked an open AI together: “${shown.text}”\n\nIn color, the words each of our browsers worked on. @quorumchamber`} note="Your names are on the picture, the link to your room isn’t. Ask the others before you post it.">
        Every color is one of you, and the words your browser worked on.
      </Picture>
      <form method="dialog"><button aria-label="Close">Close</button></form>
    </dialog>
  );
}

/** A real answer, written again at the pace it had, for whoever isn't in a room yet. */
const TRIO: Person[] = ['Ana', 'Ben', 'Cy'].map((name, i) => ({ id: i + 1, name, seat: 0, on: true }));
function Sample() {
  const [n, setN] = useState(SAMPLE.said.length);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(window.location.search).has('still')) return;
    let at = 0, id = 0;
    const go = () => { setN(at); if (at < SAMPLE.said.length) id = window.setTimeout(go, at ? SAMPLE.ms[at++] : (at++, 700)); };
    id = window.setTimeout(go, 500);
    return () => window.clearTimeout(id);
  }, []);
  const turn: Turn = { id: 1, by: 2, name: 'Ben', text: SAMPLE.ask, said: SAMPLE.said.slice(0, n), color: SAMPLE.color.slice(0, n), state: n < SAMPLE.said.length ? 'writing' : 'done', note: '' };
  return (
    <figure className={s.sample}>
      <ul><Said turn={turn} people={TRIO} /></ul>
      <figcaption>A real answer of the live model. Ana, Ben and Cy are made up, and the colors show which words called their three seats.</figcaption>
    </figure>
  );
}

export function SharedRoom() {
  const [room, setRoom] = useState<string | null>(null), [ready, setReady] = useState(false), [name, setName] = useState(''), [inside, setInside] = useState(false);
  const [v, said] = useReducer(next, NOWHERE), [up, setUp] = useState(false), [shut, setShut] = useState('');
  const [part, setPart] = useState<number | null>(null), [trouble, setTrouble] = useState(''), [holds, setHolds] = useState<readonly number[]>([]);
  const [text, setText] = useState(''), [no, setNo] = useState(''), [sent, setSent] = useState(false), [keepIt, setKeepIt] = useState<Turn | null>(null);
  const me = useRef(''), held = useRef(new Map<number, MoeSeats>()), seats = useRef<number[]>([]), taking = useRef(false), wants = useRef(true), done = useRef<[number, number, number, string][]>([]), log = useRef<HTMLDivElement>(null), low = useRef(true);

  useEffect(() => {
    const read = () => { setRoom(roomIn(window.location.hash)); setInside(false); };
    read(); setName((document.getElementById('who') as HTMLInputElement | null)?.value || kept('quorum.name')); setReady(true);
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  const fetchSeat = useCallback(async (seat: number) => {
    if (held.current.has(seat)) return;
    setPart(0);
    const { bring } = await import('@/lib/bring');
    held.current.set(seat, await bring(seat, (x) => setPart(x.done / x.of)));
  }, []);
  /** One more seat for a small room, when it can use one. */
  const another = useCallback(async (at: string) => {
    const kept = seats.current[1], seat = kept ?? (await tell(at, 'lend', { me: me.current, second: true })).body.seat;
    if (typeof seat !== 'number') return;
    await fetchSeat(seat);
    const r = await tell(at, 'lend', { me: me.current, seat, second: true });
    if (!r.ok) return;
    // Somebody else may have come by it while this browser was away.
    seats.current = r.body.seat === seat ? [seats.current[0], seat] : seats.current.slice(0, 1);
    setHolds(seats.current);
    if (kept === undefined && seats.current.length === 2) step('roomtwo');
  }, [fetchSeat]);
  /** Reads the seat this browser was given and says that it is there. `more`: it has one and wants a second. */
  const sit = useCallback(async (at: string, seat: number, more = false) => {
    if (taking.current) return;
    taking.current = true; setTrouble('');
    try {
      if (more) return await another(at);
      const t0 = performance.now(), had = held.current.has(seat);
      for (let i = 0, want = seat; i < 3; i++) {
        await fetchSeat(want);
        const r = await tell(at, 'lend', { me: me.current, seat: want });
        if (!r.ok) throw new Error(r.body.error);
        if (r.body.seat === want) { seats.current[0] = want; setHolds((h) => (h[0] === want ? h : [want])); if (!had) step('roomseat'); break; }
        want = r.body.seat!; // Somebody else came by it in the meantime.
      }
      const saves = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData, phone = window.matchMedia('(pointer: coarse)').matches;
      if (seats.current[1] !== undefined || (!had && !saves && !phone && performance.now() - t0 < QUICK_MS)) await another(at).catch(() => {});
    } catch {
      setTrouble('Your seat didn’t arrive. Its file comes from Hugging Face, so check the connection and try once more.');
    } finally {
      taking.current = false; setPart(null);
    }
  }, [another, fetchSeat]);

  // In the room: everything that is said, and the calls for the seat held here.
  useEffect(() => {
    if (!inside || !room) return;
    const out = new AbortController(), test = new URLSearchParams(window.location.search).has('test');
    me.current = myKey(room);
    let line = Promise.resolve();
    const math = (w: Work) => {
      line = line.then(async () => {
        for (const [k, seat, x] of w.calls) {
          const m = held.current.get(seat), got = m ? await work(m, seat, [k, 0, x]).catch(() => null) : null;
          if (got) done.current.push([w.id, w.at, k, got[1]]);
        }
      });
    };
    const id = window.setInterval(() => { if (done.current.length) void tell(room, 'did', { me: me.current, got: done.current.splice(0, 200) }); }, EACH_MS);
    void stay(room, me.current, name.trim(), {
      said: (e) => {
        said(e);
        if (e.what !== 'room') return;
        const mine = e.d.people.find((p) => p.id === e.d.you);
        // After a broken connection the seat is still here, and only has to be offered again.
        if (mine && wants.current) void sit(room, seats.current[0] ?? mine.seat);
      },
      work: math, up: setUp, shut: (why) => { setShut(why); setInside(false); },
    }, out.signal, test);
    return () => { out.abort(); window.clearInterval(id); };
    // The name is sent once, on the way in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inside, room, sit]);

  useEffect(() => { const el = log.current; if (el && low.current) el.scrollTop = el.scrollHeight; }, [v]);

  const enter = (seat: boolean) => {
    const mine = room ?? secret(12);
    keep('quorum.name', name.trim());
    wants.current = seat; setShut('');
    step(room ? 'entered' : 'begun');
    if (!room) { window.history.replaceState(null, '', `#${mine}`); setRoom(mine); }
    setInside(true);
  };
  const ask = async (q: string) => {
    if (!room || !q.trim()) return;
    setNo(''); low.current = true;
    const r = await tell(room, 'say', { me: me.current, text: q.trim() });
    if (!r.ok) return setNo(r.body.error ? r.body.error.charAt(0).toUpperCase() + r.body.error.slice(1) : 'That didn’t go through. Try again.');
    step('roomask'); setText('');
  };
  const invite = async () => {
    const url = linkTo(room!, window.location.origin);
    step('roomlink');
    if (navigator.share && window.matchMedia('(pointer: coarse)').matches) return void navigator.share({ url, text: 'Come into our room. It has an AI in it.' }).catch(() => {});
    await navigator.clipboard.writeText(url).then(() => { setSent(true); window.setTimeout(() => setSent(false), 1800); }, () => {});
  };
  const sum = useMemo(() => tally(v.turns), [v.turns]), mine = v.turns.some((t) => t.by === v.you && (t.state === 'line' || t.state === 'writing'));

  if (!inside) return (
    <>
      <Came to="room" />
      <Nav solid />
      <main className={s.door}>
        <div className={`wrap ${s.open}`}>
          <div>
            <h1 className="display">{room ? 'This group chat is inside an AI' : 'Put your group chat inside an AI'}</h1>
            <p className="lede">{room ? 'Come in and take one of its 1,024 seats. Whatever anybody asks, all of you read the answer as it is written, and the words your browser worked on get your color.' : 'Send your friends one link. Each of you takes one of its 1,024 seats, and whatever anybody asks, the words your browser worked on get your color.'}</p>
            <form className={s.enter} onSubmit={(e: FormEvent) => { e.preventDefault(); enter(true); }}>
              <label htmlFor="who">Your name in the room</label>
              <div><input id="who" value={name} maxLength={20} autoComplete="given-name" onChange={(e) => setName(e.target.value)} placeholder="Ana" /><button className="btn btn-primary" disabled={!ready}>{room ? 'Come in' : 'Start a room'}</button></div>
              <p>A seat is 13 MB, and while a room is small a computer takes two. No wallet, nothing to install. <button type="button" onClick={() => enter(false)}>Only read along</button></p>
              {shut && <p className={s.trouble} role="alert">{shut.charAt(0).toUpperCase() + shut.slice(1)}</p>}
            </form>
          </div>
          <Sample />
        </div>
        <div className="wrap">
          <section className={s.how}>
            <h2 className="display">How a word gets your color</h2>
            <div>
              <p>The AI is OLMoE, an open model made of 1,024 experts. Every word of an answer is worked out by 128 of them, and in a room each of you holds one or two that answers call for all the time.</p>
              <p>Our six machines write the answer. Whenever a word calls your seat, your browser is sent the same numbers, does the same math and sends back a fingerprint. When that matches ours to the byte, the word is yours. If it was called for by several of you, it goes to whoever has the fewest.</p>
              <p>Anyone with the link can come in, up to 30 of you. A room is forgotten half an hour after the last one has left.</p>
            </div>
          </section>
        </div>
      </main>
      <Footer />
    </>
  );

  const self = v.people.find((p) => p.id === v.you), others = v.people.length - 1;
  const has = self?.on ? holds.map((n) => n.toLocaleString('en-US')) : [], used = v.people.reduce((n, p) => n + (p.on ? 1 : 0) + (p.on && typeof p.second === 'number' ? 1 : 0), 0);
  const seatLine = part !== null ? `Reading your ${holds.length ? 'second ' : ''}seat, ${Math.round(part * 100)}%` : has.length ? `You hold ${has.length > 1 ? 'seats' : 'seat'} ${has.join(' and ')}` : 'You have no seat yet';
  return (
    <>
      <Nav solid />
      <main className={s.room}>
        <aside className={s.side}>
          <h2>{up ? (others ? `${v.people.length} of you are here` : 'You are the first one here') : v.you ? 'Connecting again' : 'Coming in'}</h2>
          <ul>
            {v.people.map((p) => (
              <li key={p.id}>
                <i style={{ background: p.on ? colorOf(p.id) : 'transparent', borderColor: colorOf(p.id) }} data-lined={lined(p.id) || undefined} />
                <span>{p.name}{p.id === v.you && <small> you</small>}</span>
                <b>{p.on || sum.get(p.id) ? words(sum.get(p.id) ?? 0) : 'no seat'}</b>
              </li>
            ))}
          </ul>
          <button type="button" className={`btn ${others ? 'btn-ghost' : 'btn-primary'} ${s.invite}`} onClick={() => void invite()}>{sent ? 'Link copied' : 'Invite friends'}</button>
          <div className={s.seat}>
            <p role="status">{seatLine}</p>
            {part !== null ? <progress value={part} aria-label="Your seat" /> : self && (!holds.length ? <button type="button" onClick={() => { wants.current = true; void sit(room!, self.seat); }}>Take one, 13 MB</button> : has.length === 1 && used < ENOUGH && <button type="button" onClick={() => void sit(room!, self.seat, true)}>Take one more, 13 MB</button>)}
            {trouble && <p className={s.trouble}>{trouble}</p>}
          </div>
          <p className={s.why}>Our machines answer first. Your browsers do the same math again, and a matching result gives a word its color.</p>
        </aside>
        <section className={s.talk} aria-label="Conversation">
          <div className={s.log} ref={log} onScroll={(e) => { const el = e.currentTarget; low.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
            {v.turns.length ? <ul>{v.turns.map((t) => <Said key={t.id} turn={t} people={v.people} onKeep={setKeepIt} />)}</ul> : up && (
              <div className={s.first}>
                <h1 className="display">Ask it something about the {others ? `${v.people.length} of you` : 'group'}</h1>
                <p>It knows the names of everybody who is here{others ? '' : ', so send the link first'}.</p>
                <ul>{FIRST.map((q) => <li key={q}><button type="button" onClick={() => void ask(q)}>{q}</button></li>)}</ul>
              </div>
            )}
          </div>
          <form className={s.composer} onSubmit={(e) => { e.preventDefault(); if (!mine) void ask(text); }}>
            <input value={text} maxLength={LONGEST} onChange={(e) => setText(e.target.value)} aria-label="Ask the room’s AI" placeholder="Ask something" enterKeyHint="send" autoComplete="off" />
            <button className="btn btn-primary" disabled={!up || mine || !text.trim()}>Ask</button>
            {no && <p className={s.trouble} role="alert">{no}</p>}
          </form>
        </section>
        {keepIt && <Keep turn={keepIt} people={v.people} onClose={() => setKeepIt(null)} />}
      </main>
    </>
  );
}
