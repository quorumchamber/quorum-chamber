'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { drawAnswer, drawOwn, drawTwo, type Told } from '@/lib/picture';
import { slug, spoken } from '@/lib/subjects';
import s from './AnswerPicture.module.css';
import { Picture } from './Picture';

export type { Told };

const n = (v: number) => v.toLocaleString('en-US');
/** Something to ask next, about another subject than the answer on the page. */
const NEXT = [['Poetry', 'Write a short poem about the sea at night.'], ['Code', 'How do I center a div in CSS?']] as const;

/** The last answer, drawn as the seats it called, to save or to post. Two answers that leaned toward different subjects can stand side by side. */
export function AnswerPicture({ told, before, ask }: { told: Told; before: Told | null; ask: ((q: string) => void) | null }) {
  const [both, setBoth] = useState(false), [all, setAll] = useState(false), two = both && !!before, own = !both && !all ? told.own : null;
  const draw = useCallback((c: HTMLCanvasElement, face: string, mono: string) => (two && before ? drawTwo(c, [before, told], face) : own ? drawOwn(c, told.asked, own, face) : drawAnswer(c, told, face, mono)), [told, before, two, own]);
  const next = NEXT.find(([name]) => name !== told.lean?.name)![1];
  const tools = told.own || before ? (
    <div className={s.pick} role="group" aria-label="What to draw">
      {told.own && <button type="button" aria-pressed={!!own} onClick={() => { setBoth(false); setAll(false); }}>What my browser did</button>}
      <button type="button" aria-pressed={!two && !own} onClick={() => { setBoth(false); setAll(true); }}>{told.own ? 'Every expert' : 'This answer'}</button>
      {before && <button type="button" aria-pressed={two} onClick={() => setBoth(true)}>Next to {spoken(before.lean!.name)}</button>}
    </div>
  ) : told.lean ? (
    <button type="button" className={s.next} disabled={!ask} onClick={() => { setBoth(true); ask?.(next); }}>Ask “{next}” and see the two side by side</button>
  ) : null;
  return (
    <Picture id="picture" draw={draw} name={`quorum-${own ? 'mine-' : ''}${two && before ? `${before.fingerprint.slice(0, 4)}-` : ''}${told.fingerprint.slice(0, 8)}.png`} url="https://quorumchamber.com/live/" tools={tools}
      text={two ? `I asked one open AI two questions, and each one woke a different crowd of its experts. It runs split across ${told.machines} machines.\n\nShow me yours. @quorumchamber`
        : own ? `I asked an open AI a question, and my own browser worked on ${own.did === own.of ? `all ${own.of}` : `${own.did} of the ${own.of}`} words. ${own.seats.length === 1 ? 'One of its 1,024 experts runs' : `${own.seats.length} of its 1,024 experts run`} in my tab.\n\nHow many words can yours do? @quorumchamber`
        : `I asked an open AI that runs split across ${told.machines} machines. This is every expert it called to write the answer.\n\nWhat does yours look like? @quorumchamber`}
      label={two && before ? `The seats two answers called, drawn as rings: one leaned toward ${spoken(before.lean!.name)}, the other toward ${spoken(told.lean!.name)}.`
        : own ? `The answer in large words, with the ${own.did} this browser worked on in color, and its ${own.seats.length === 1 ? 'seat' : 'seats'} in the ring of 1,024.`
        : `The ${n(told.calls.filter((c) => c > 0).length)} seats this answer called, drawn as rings, with the question and the answer beside them.`}
      title={two ? 'One AI, two questions' : own ? 'What your browser did' : 'What your answer looks like'} note={`Your ${two ? 'questions are' : 'question is'} written on the picture, so read ${two ? 'them' : 'it'} once before you share it.`}>
      {two && before
        ? <>The same 1,024 experts both times. In color are the seats the model calls most for {spoken(before.lean!.name)}, then the ones it calls most for {spoken(told.lean!.name)}.</>
        : own ? 'The words in color called a seat in this tab. Our machines answered those calls too, and your browser came to the same bytes.'
        : told.lean
          ? <>Every dot is one of the model’s 1,024 experts, bigger when it was called more often. The ones in color are the seats it <Link href={`/atlas/#live/${slug(told.lean.name)}`}>calls most for {spoken(told.lean.name)}</Link>, and this answer went to them {told.lean.lift.toFixed(1)} times as often as other subjects do.</>
          : 'Every dot is one of the model’s 1,024 experts. The bigger ones were called more often to write this answer, and another question lights up others.'}
    </Picture>
  );
}
