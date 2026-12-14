'use client';

import { useState } from 'react';
import { brand } from '@/lib/brand';

/** The token's address with a copy button. Renders nothing until brand.mint is set at launch. */
export function Contract({ className = '', compact = false }: { className?: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const mint = brand.mint;
  if (!mint) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(mint);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <span className={`contract ${className}`}>
      <span className="contract-k">{brand.ticker ? `$${brand.ticker}` : 'Token'}</span>
      <span className="contract-v" title={mint}>
        {!compact && <span className="contract-full">{mint}</span>}
        <span className={compact ? '' : 'contract-short'}>{mint.slice(0, 6)}…{mint.slice(-6)}</span>
      </span>
      <button type="button" className="contract-b" onClick={copy} aria-label="Copy the token address">
        {copied ? 'Copied' : 'Copy'}
      </button>
    </span>
  );
}
