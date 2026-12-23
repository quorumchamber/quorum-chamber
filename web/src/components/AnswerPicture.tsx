'use client';

import { useCallback } from 'react';
import { drawAnswer, type Told } from '@/lib/picture';
import { Picture } from './Picture';

export type { Told };

const n = (v: number) => v.toLocaleString('en-US');

/** The last answer, drawn as the seats it called, to save or to post. */
export function AnswerPicture({ told }: { told: Told }) {
  const draw = useCallback((c: HTMLCanvasElement, face: string, mono: string) => drawAnswer(c, told, face, mono), [told]);
  return (
    <Picture id="picture" draw={draw} name={`quorum-${told.fingerprint.slice(0, 8)}.png`} url="https://quorumchamber.com/live/"
      text={`I asked an open AI that runs split across ${told.machines} machines. This is every expert it called to write the answer.\n\nWhat does yours look like? @quorumchamber`}
      label={`The ${n(told.calls.filter((c) => c > 0).length)} seats this answer called, drawn as rings, with the question and the answer beside them.`}
      title="What your answer looks like" note="Your question is written on the picture, so read it once before you share it.">
      Every dot is one of the model’s 1,024 experts. The bigger ones were called more often to write this answer, and another question lights up others.
    </Picture>
  );
}
