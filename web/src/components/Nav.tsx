import Link from 'next/link';
import { Mark } from './Mark';
import { Elsewhere } from './Elsewhere';
import { brand } from '@/lib/brand';

/** Its button goes where a seat takes one press and no wallet. On the pages about seats it goes on to `hold`, where a wallet keeps one. */
export function Nav({ solid = false, hold }: { solid?: boolean; hold?: string }) {
  return (
    <header className={solid ? 'nav nav-solid' : 'nav'}>
      <div className="wrap nav-in">
        <Link href="/" className="wordmark" aria-label={`${brand.name} home`}>
          <Mark />
          {brand.name}
        </Link>
        <nav className="nav-links" aria-label="Main">
          <Link href="/#what">How it works</Link>
          <Link href="/#holders">Holders</Link>
          <Link href="/live/">Live chamber</Link>
          <Link href="/#road">Roadmap</Link>
          <Link href="/#record">Record</Link>
          <Link href="/atlas/">Atlas</Link>
          <Link href="/docs/">Docs</Link>
          <Elsewhere />
          <Link href={hold ?? '/sit/'} className="btn btn-primary">{hold ? 'Hold a seat' : 'Take a seat'}</Link>
          <details className="menu">
            <summary>Menu</summary>
            <div className="menu-list">
              <Link href="/#what">How it works</Link>
              <Link href="/#holders">Holders</Link>
              <Link href="/live/">Live chamber</Link>
              <Link href="/#road">Roadmap</Link>
              <Link href="/#record">Record</Link>
              <Link href="/atlas/">Atlas</Link>
              <Link href="/docs/">Docs</Link>
              {brand.npmLive && <a href={brand.npmUrl} rel="noopener noreferrer" target="_blank">npm</a>}
              {brand.github && <a href={brand.github} rel="noopener noreferrer" target="_blank">GitHub</a>}
              {brand.x && <a href={brand.x} rel="noopener noreferrer" target="_blank">X</a>}
            </div>
          </details>
        </nav>
      </div>
    </header>
  );
}
