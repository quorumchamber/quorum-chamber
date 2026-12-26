// With the switch on, a question of fact is looked up on Wikipedia while it is still in the box, so that the model has read what is
// there by the time Ask is pressed. Off until somebody turns it on: what is typed goes to Wikipedia from their browser.
import { useEffect, useRef, useState } from 'react';
import { lookUp, MOST_READ, searchFor, worthLooking, type Found } from './lookup';
import { ofUs } from './ofUs';
import { noteOn } from './notes';
import { workOut } from './pencil';
import { pauseAfter } from './soon';

const KEPT = 'quorum-look-first', LONGEST_MS = 8000;
/** The same question with and without its question mark is looked up once. */
const keyOf = (text: string) => text.trim().replace(/[?.!\s]+$/, '').toLowerCase();
export const wantsLook = (q: string): boolean => worthLooking(q) && !ofUs(q) && !noteOn(q) && !workOut(q) && q.trim().split(/\s+/).length >= 3;

type Asked = { p: Promise<Found | null>; got?: Found | null };
/** `may`: nothing else is going on. `before`: the question before this one, for "when was it built?". */
export function useLookFirst(draft: string, may: boolean, before?: string) {
  const [on, setOn] = useState(false), [now, setNow] = useState<{ key: string; /** Null: Wikipedia has nothing. Undefined: still looking. */ found?: Found | null; /** What was found for the question as it stood before. */ was?: Found } | null>(null);
  const asked = useRef(new Map<string, Asked>());
  useEffect(() => { try { setOn(localStorage.getItem(KEPT) === '1'); } catch { /* A private window may not keep anything. */ } }, []);
  const set = (is: boolean) => { setOn(is); try { localStorage.setItem(KEPT, is ? '1' : '0'); } catch { /* the same */ } };

  const look = (q: string): Asked => {
    const text = searchFor(q, before), key = keyOf(text), had = asked.current.get(key);
    if (had) return had;
    const mine: Asked = { p: Promise.resolve(null) };
    // One that failed is tried again the next time.
    mine.p = lookUp(text, MOST_READ, AbortSignal.timeout(LONGEST_MS)).then((f) => (mine.got = f), () => { asked.current.delete(key); return null; });
    asked.current.set(key, mine);
    return mine;
  };

  const wanted = on && may && wantsLook(draft);
  useEffect(() => {
    if (!wanted) return setNow(null);
    const key = keyOf(searchFor(draft, before));
    const go = () => {
      const a = look(draft);
      setNow((n) => ({ key, found: a.got, was: n?.found ?? n?.was }));
      void a.p.then((found) => setNow((n) => (n?.key === key ? { key, found } : n)));
    };
    if (asked.current.has(key)) return go();
    const t = setTimeout(go, pauseAfter(draft));
    return () => clearTimeout(t);
  }, [draft, wanted, before]);

  return {
    on, set, wanted,
    looking: !!now && now.found === undefined,
    none: now?.found === null,
    /** To be read ahead: what was found, or what was found before the last words were typed. */
    found: now?.found ?? now?.was ?? null,
    /** What was found for exactly this question, once it is there. */
    has: (q: string) => asked.current.get(keyOf(searchFor(q, before)))?.got,
    get: (q: string) => look(q).p,
  };
}
