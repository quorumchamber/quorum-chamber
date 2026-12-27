// A question about a project is begun where it is typed. Its documents are read while somebody looks at them, the passages the question is about while it is typed or
// a pointer rests on it, and the answer starts before Ask. /live/ goes on from whatever there is by then.
import { useEffect, useMemo, useRef, useState } from 'react';
import { newSeed } from './again';
import type { Project } from './ask';
import { A_PAGE, leaveSoon, mayBeginHere, newSoon, seenHere } from './begin';
import { along, leadFor, NOTHING, sentAbout, typeOn, type Grabbed, type Typed } from './grab';
import { useEarly } from './readEarly';
import { pauseAfter, worthBeginning, type Soon } from './soon';

const none = () => [], still = () => {};

export function useAskAhead(g: Grabbed | null, draft: string) {
  const [may, setMay] = useState(false), [typed, setTyped] = useState<Typed>(NOTHING), soon = useRef<Soon | null>(null), pause = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { let alive = true; if (g) void mayBeginHere().then((yes) => { if (alive) setMay(yes && !!seenHere()?.early); }); return () => { alive = false; }; }, [g]);
  useEffect(() => {
    if (!g) return setTyped(NOTHING);
    setTyped((was) => typeOn(g, was, draft, false));
    const t = setTimeout(() => setTyped((was) => typeOn(g, was, draft, true)), pauseAfter(draft));
    return () => clearTimeout(t);
  }, [g, draft]);
  const lead = useMemo(() => (g ? leadFor(g, typed, '', false).lead : ''), [g, typed]), ahead = useEarly(typed.rested ? draft : '', may && !!g, A_PAGE, none, still, lead);
  const asked = (q: string) => { const found = g && (along(g, typeOn(g, typed, q, true), '') ?? undefined); return found && { found, body: { messages: [{ role: 'user' as const, content: sentAbout(q, found) }], maxTokens: A_PAGE, temperature: 0 } }; };

  useEffect(() => {
    soon.current?.drop();
    const q = draft.trim(), a = asked(q);
    if (!may || !a || !ahead.ready || !a.body.messages[0].content.startsWith(lead) || !worthBeginning(q) || !(typed.one || /[?!.]$/.test(q))) return;
    pause.current = setTimeout(() => (soon.current ??= newSoon()).begin({ ...a.body, seed: newSeed(), ...{ early: ahead.name() } }, still), typed.rested && typed.typed === draft ? 0 : pauseAfter(q));
    return () => clearTimeout(pause.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, g, may, lead, ahead.ready]);
  useEffect(() => () => { clearTimeout(pause.current); soon.current?.drop(); }, []);

  /** The question is asked, and /live/ is about to open: what it gets, along with an answer that has begun. */
  return { press(q: string): Pick<Project, 'found' | 'early'> {
    clearTimeout(pause.current);
    const a = asked(q.trim()), begun = !!a && !!soon.current?.press(a.body), early = ahead.taken();
    if (begun) { leaveSoon(soon.current!); soon.current = null; }
    return { found: a?.found, early: begun ? undefined : early };
  } };
}
