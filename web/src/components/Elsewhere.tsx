import { brand } from '@/lib/brand';

const LINKS = [
  { label: 'GitHub', title: 'The code: github.com/quorumchamber/quorum-chamber', href: brand.github },
  { label: 'npm', title: `The package: npm · ${brand.npm}`, href: brand.npmLive ? brand.npmUrl : null },
  { label: 'X', title: 'Updates: x.com/quorumchamber', href: brand.x },
];

/** The code, the package and the updates, as words after a hairline in every page header. A link with no address yet is left out. */
export function Elsewhere() {
  const live = LINKS.filter((l) => l.href);
  if (live.length === 0) return null;
  return (
    <span className="elsewhere">
      {live.map((l) => (
        <a key={l.label} href={l.href as string} rel="noopener noreferrer" target="_blank" title={l.title}>
          {l.label}
          <svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M7 17 17 7M8 7h9v9" />
          </svg>
        </a>
      ))}
    </span>
  );
}
