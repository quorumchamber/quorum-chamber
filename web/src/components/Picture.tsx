'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { step } from '@/lib/step';
import s from './AnswerPicture.module.css';

type Props = {
  /** Draws the picture. A new function draws it again. */
  draw: (c: HTMLCanvasElement, face: string, mono: string) => void;
  name: string; text: string; url: string; label: string; title: string; note: string; children: ReactNode; id?: string; className?: string;
  /** Something to press between the words and the buttons. */
  tools?: ReactNode;
};

/** A picture made on this page, to save or to post. */
export function Picture({ draw, name, text, url, label, title, note: hint, children, id, className, tools }: Props) {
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
      draw(cv.current, getComputedStyle(document.body).fontFamily, getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace');
      cv.current.toBlob((b) => {
        if (gone || !b) return;
        const f = new File([b], name, { type: 'image/png' });
        setFile(f);
        setShare(matchMedia('(pointer: coarse)').matches && !!navigator.canShare?.({ files: [f] }));
      }, 'image/png');
    });
    return () => { gone = true; };
  }, [draw, name]);

  const save = () => {
    if (!file) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  const post = async () => {
    if (!file) return; step('post');
    if (share) return void navigator.share({ files: [file], text: `${text}\n${url}` }).catch(() => {});
    const copied = await navigator.clipboard?.write([new ClipboardItem({ 'image/png': file })]).then(() => true, () => false);
    setNote(copied ? 'The picture is copied. Paste it into your post.' : 'Save the picture, then add it to your post.');
    window.open(`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`, '_blank', 'noopener');
  };

  return (
    <section id={id} className={`${className ?? 'panel'} ${s.box}`} aria-label={title}>
      <canvas ref={cv} className={s.canvas} width={1600} height={900} role="img" aria-label={label} />
      <div className={s.side}>
        <h2>{title}</h2>
        <p>{children}</p>
        {tools}
        <div className={s.acts}>
          <button type="button" className="btn btn-primary" onClick={() => void post()} disabled={!file}>{share ? 'Share it' : 'Post it'}</button>
          <button type="button" className="btn btn-ghost" onClick={save} disabled={!file}>Save it</button>
        </div>
        <p className={s.note} role="status">{note || hint}</p>
      </div>
    </section>
  );
}
