'use client';

import { useEffect, useRef, useState } from 'react';
import { drawAnswer, type Told } from '@/lib/picture';
import s from './AnswerPicture.module.css';

export type { Told };

const n = (v: number) => v.toLocaleString('en-US');

/** The last answer, drawn as the seats it called, to save or to post. */
export function AnswerPicture({ told }: { told: Told }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [share, setShare] = useState(false);
  const [note, setNote] = useState('');

  // Made before anybody presses a button, because a browser only lets a press copy or share what is ready.
  useEffect(() => {
    let gone = false;
    setFile(null);
    setNote('');
    void document.fonts.ready.then(() => {
      if (gone || !cv.current) return;
      drawAnswer(cv.current, told, getComputedStyle(document.body).fontFamily, getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace');
      cv.current.toBlob((b) => {
        if (gone || !b) return;
        const f = new File([b], `quorum-${told.fingerprint.slice(0, 8)}.png`, { type: 'image/png' });
        setFile(f);
        setShare(matchMedia('(pointer: coarse)').matches && !!navigator.canShare?.({ files: [f] }));
      }, 'image/png');
    });
    return () => { gone = true; };
  }, [told]);

  const text = `I asked an open AI that runs split across ${told.machines} machines. This is every expert it called to write the answer.\n\nWhat does yours look like? @quorumchamber`, url = 'https://quorumchamber.com/live/';
  const save = () => {
    if (!file) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  const post = async () => {
    if (!file) return;
    if (share) return void navigator.share({ files: [file], text: `${text}\n${url}` }).catch(() => {});
    const copied = await navigator.clipboard?.write([new ClipboardItem({ 'image/png': file })]).then(() => true, () => false);
    setNote(copied ? 'The picture is copied. Paste it into your post.' : 'Save the picture, then add it to your post.');
    window.open(`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`, '_blank', 'noopener');
  };

  const used = told.calls.filter((c) => c > 0).length;
  return (
    <section id="picture" className={`panel ${s.box}`} aria-label="This answer as a picture">
      <canvas ref={cv} className={s.canvas} width={1600} height={900} role="img" aria-label={`The ${n(used)} seats this answer called, drawn as rings, with the question and the answer beside them.`} />
      <div className={s.side}>
        <h2>What your answer looks like</h2>
        <p>Every dot is one of the model’s 1,024 experts. The bigger ones were called more often to write this answer, and another question lights up others.</p>
        <div className={s.acts}>
          <button type="button" className="btn btn-primary" onClick={() => void post()} disabled={!file}>{share ? 'Share it' : 'Post it'}</button>
          <button type="button" className="btn btn-ghost" onClick={save} disabled={!file}>Save it</button>
        </div>
        <p className={s.note} role="status">{note || 'Your question is written on the picture, so read it once before you share it.'}</p>
      </div>
    </section>
  );
}
