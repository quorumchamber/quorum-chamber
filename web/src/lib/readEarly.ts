// A long text in the box is read while the question is still being thought of, so that Ask has little left to wait for.
import { useCallback, useEffect, useRef, useState } from 'react';
import { told, type ChatBody } from './floor.ts';

type Msgs = NonNullable<ChatBody['messages']>;
/** Shorter than this, a message is read in a moment anyway. */
export const LONG_ENOUGH = 300;
/** Typing on by less than this waits for more of it. */
const MORE = 60;

/** Whether the floor should be told again: enough was added, or what it was told has changed. */
export const worthTelling = (told: string, now: string): boolean =>
  now.trim().length >= LONG_ENOUGH && (!told || !now.startsWith(told) || now.length - told.length >= MORE);

/** The floor's "your message is 5120 tokens long, …; keep it under 3400", told to somebody who counts in pages. Anything else that went wrong is no news to them. */
export function tooLong(why: string): string {
  const [, is, most] = /is (\d+) tokens long.* under (\d+)/.exec(why) ?? [];
  return is ? `That is ${Number(is).toLocaleString('en-US')} tokens with the few lines that go in front of it. The model reads ${Number(most).toLocaleString('en-US')} at a time, about five pages.` : '';
}

/** A name the floor takes: 16 small letters and digits. */
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

/** `heat`: how often each seat was called for the part just read. */
export type EarlyRead = { got: number; of: number; heat?: number[] };

/** `most`: how long the answer may be, in tokens. `before`: the talk so far. `on`: the floor can do it, and nothing else is going on. `heard`: called with every part, and whether it is the first of a new text.
 *  `lead`: what goes in front of the question. Another one is read at once, however short the question still is. */
export function useEarly(draft: string, on: boolean, most: number, before: () => Msgs, heard: (d: EarlyRead, first: boolean) => void, lead = '') {
  const [read, setRead] = useState<EarlyRead | null>(null), /** Why the text can't be read, in the floor's words. */ [no, setNo] = useState('');
  const id = useRef(''), sent = useRef(''), led = useRef(''), ac = useRef<AbortController | null>(null), now = useRef({ before, heard });
  now.current = { before, heard };

  useEffect(() => {
    const text = lead + draft.trimStart(), other = !!lead && led.current !== lead;
    if (!on || (!lead && text.trim().length < LONG_ENOUGH)) {
      ac.current?.abort();
      sent.current = '';
      setRead(null);
      setNo('');
      return;
    }
    if (!(lead && (other || !sent.current)) && !worthTelling(sent.current, text)) return;
    // A page pasted in one go is told at once. Somebody typing is left to finish the thought.
    const t = setTimeout(() => {
      // The floor goes on from the one before without a stop, if it is still listened to when this one gets there.
      const old = ac.current, mine = (ac.current = new AbortController());
      mine.signal.addEventListener('abort', () => old?.abort());
      let first = !sent.current || (other && !lead.startsWith(led.current.trimEnd()));
      sent.current = text;
      led.current = lead;
      if (first && other) setRead(null);
      id.current ||= newId();
      told('early', { id: id.current, maxTokens: most, messages: [...now.current.before(), { role: 'user', content: text }] }, {
        read: (d: EarlyRead) => { old?.abort(); if (ac.current !== mine) return; setNo(''); setRead(d); now.current.heard(d, first); first = false; },
      }, mine.signal)
        .catch((e: Error) => { if (ac.current !== mine || mine.signal.aborted) return; setRead(null); setNo(tooLong(e.message)); })
        .finally(() => old?.abort());
    }, other ? 0 : lead && !sent.current ? 60 : text.length - sent.current.length >= LONG_ENOUGH ? 60 : 700);
    return () => clearTimeout(t);
  }, [draft, on, lead]);
  useEffect(() => () => ac.current?.abort(), []);

  /** The name it is read under, if any of it is. */
  const name = useCallback(() => (sent.current ? id.current : ''), []);
  /** The question is being asked: gives the name it was read under, if any of it was. */
  const taken = useCallback((): string | undefined => {
    const was = name();
    // It is read on until the question gets there, and the floor ends it.
    ac.current = null;
    id.current = sent.current = '';
    setRead(null);
    setNo('');
    return was || undefined;
  }, []);
  return { read, taken, no, name, /** What goes in front has been read to its end. */ ready: !!lead && led.current === lead && !!sent.current && !!read && read.got >= read.of };
}
