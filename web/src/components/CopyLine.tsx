'use client';

import { useState } from 'react';
import s from './CopyLine.module.css';

/** A command and the button that copies it. */
export function CopyLine({ text, label, onCopy }: { text: string; label: string; onCopy?: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text).then(() => { setCopied(true); onCopy?.(); window.setTimeout(() => setCopied(false), 1600); }, () => {});
  };
  return (
    <div className={s.cmd}>
      <code>{text}</code>
      <button type="button" className="contract-b" onClick={() => void copy()} aria-label={label}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
}
