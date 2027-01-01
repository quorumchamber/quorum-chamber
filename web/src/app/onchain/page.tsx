import type { Metadata } from 'next';
import Link from 'next/link';
import { Footer } from '@/components/Footer';
import { Nav } from '@/components/Nav';
import { Words } from '@/components/Words';
import { brand } from '@/lib/brand';
import { ONCHAIN, SEE } from '@/lib/onchain';
import { preview } from '@/lib/preview';
import s from './onchain.module.css';

const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const count = ONCHAIN.reduce((n, g) => n + g.rows.length, 0);

export const metadata: Metadata = {
  title: 'Every address we use | Quorum',
  description: `The program, the models, the money and our own wallets on Solana mainnet: ${count} addresses, each one opens on a block explorer.`,
  ...preview('Every address we use.', `${count} addresses on Solana mainnet, each one opens on a block explorer.`, '/og-onchain.jpg', 'Quorum\u2019s four model accounts on Solana, each with its seat count, weights root and address'),
};

function Key({ at }: { at: string }) {
  return (
    <a className={s.key} href={SEE(at)} target="_blank" rel="noopener noreferrer" aria-label={`${at} on Solscan`}>
      <b>{at.slice(0, 4)}</b>{at.slice(4, -4)}<b>{at.slice(-4)}</b>
    </a>
  );
}

export default function OnchainPage() {
  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><Words>Every address we use.</Words><br /><span className="lit"><Words>Check each one.</Words></span></h1>
            <p className="lede">Quorum runs on Solana mainnet. The program, the four models, the money and our own wallets are all here, {count} addresses, and each one opens on a block explorer.</p>
          </header>
          {ONCHAIN.map((g) => (
            <section key={g.title} className={s.group} aria-labelledby={slug(g.title)}>
              <div className={s.side}>
                <h2 id={slug(g.title)}>{g.title}</h2>
                <p>{g.note}</p>
              </div>
              <ul className={s.rows}>
                {g.rows.map((r) => (
                  <li key={r.at}>
                    <span className={s.what}><b>{r.name}</b><small>{r.what}</small></span>
                    <Key at={r.at} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <section className={s.group} aria-labelledby="rest">
            <div className={s.side}>
              <h2 id="rest">The rest</h2>
              <p>The code, the node you can run, and the numbers the floor keeps.</p>
            </div>
            <ul className={s.rows}>
              {brand.onchainLive && <li><span className={s.what}><b>From a terminal</b><small>The program, its upgrade key and every model root, read from Solana by your own computer</small></span><code className={s.go}>npx quorumchamber onchain</code></li>}
              {brand.github && <li><span className={s.what}><b>Source</b><small>The program, the node and this site</small></span><a className={s.go} href={brand.github} target="_blank" rel="noopener noreferrer">github.com/quorumchamber/quorum-chamber</a></li>}
              <li><span className={s.what}><b>The node</b><small>What a machine runs to hold seats</small></span><a className={s.go} href={brand.npmUrl} target="_blank" rel="noopener noreferrer">npm · {brand.npm}</a></li>
              <li><span className={s.what}><b>Paid answers</b><small>Every answer bought for a cent, with its transaction</small></span><Link className={s.go} href="/settle/">/settle/</Link></li>
              <li><span className={s.what}><b>Floor numbers</b><small>Calls, answers and checks, as the floor counts them</small></span><a className={s.go} href="https://quorum-floor.onrender.com/v1/status" target="_blank" rel="noopener noreferrer">/v1/status</a></li>
            </ul>
          </section>
        </div>
      </main>
      <Footer />
    </>
  );
}
