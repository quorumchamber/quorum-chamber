import { brand } from '@/lib/brand';

const LINKS = [
  {
    label: `npm · ${brand.npm}`,
    href: brand.npmLive ? brand.npmUrl : null,
    box: '0 0 24 24',
    size: 16,
    d: 'M1.763 0C.786 0 0 .786 0 1.763v20.474C0 23.214.786 24 1.763 24h20.474c.977 0 1.763-.786 1.763-1.763V1.763C24 .786 23.214 0 22.237 0zM5.13 5.323l13.837.019-.009 13.836h-3.464l.01-10.382h-3.456L12.04 19.17H5.113z',
  },
  {
    label: 'X',
    href: brand.x,
    box: '0 0 24 24',
    size: 15,
    d: 'M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z',
  },
];

/** npm and X as icon links in every page header. A link with no address yet is left out. */
export function Elsewhere() {
  const live = LINKS.filter((l) => l.href);
  if (live.length === 0) return null;
  return (
    <span className="elsewhere">
      {live.map((l) => (
        <a key={l.label} href={l.href as string} rel="noopener noreferrer" target="_blank" aria-label={l.label} title={l.label}>
          <svg viewBox={l.box} width={l.size} height={l.size} aria-hidden="true">
            <path d={l.d} fill="currentColor" />
          </svg>
        </a>
      ))}
    </span>
  );
}
