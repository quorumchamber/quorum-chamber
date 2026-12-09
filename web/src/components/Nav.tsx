import Link from 'next/link';
import { Mark } from './Mark';
import { brand } from '@/lib/brand';

export function Nav({ solid = false }: { solid?: boolean }) {
  return (
    <header className={solid ? 'nav nav-solid' : 'nav'}>
      <div className="wrap nav-in">
        <Link href="/" className="wordmark" aria-label={`${brand.name} home`}>
          <Mark />
          {brand.name}
        </Link>
        <nav className="nav-links" aria-label="Main">
          <Link href="/#split">How it splits</Link>
          <Link href="/#holders">Holders</Link>
          <Link href="/#live">Live chamber</Link>
          <Link href="/#record">Record</Link>
          <Link href="/atlas/">Atlas</Link>
          <Link href="/docs/">Docs</Link>
          <Link href="/#seat" className="btn btn-primary">Take a seat</Link>
          <details className="menu">
            <summary>Menu</summary>
            <div className="menu-list">
              <Link href="/#split">How it splits</Link>
              <Link href="/#holders">Holders</Link>
              <Link href="/#live">Live chamber</Link>
              <Link href="/#record">Record</Link>
              <Link href="/atlas/">Atlas</Link>
              <Link href="/docs/">Docs</Link>
            </div>
          </details>
        </nav>
      </div>
    </header>
  );
}
