import Link from 'next/link';
import { Mark } from './Mark';
import { brand, launched, tokenUrl } from '@/lib/brand';
import s from './Footer.module.css';

export function Footer() {
  return (
    <footer className={s.foot}>
      <div className={`wrap ${s.in}`}>
        <div className={s.brand}>
          <Link href="/" className="wordmark"><Mark />{brand.name}</Link>
          <p className={s.line}>One open model, seated across the machines of the people who hold it. Settled in USDC on Solana. {launched ? 'The token trades on Meteora.' : 'The token launches on Meteora.'}</p>
          <p className={s.credit}>Photos: NASA, ISS crews. Silicon by Rob Bulmahn (<a href="https://creativecommons.org/licenses/by/2.0/" rel="noopener noreferrer" target="_blank">{'CC\u00a0BY\u00a02.0'}</a>) and Fritzchens Fritz (CC0).</p>
        </div>
        <div className={s.cols}>
          <div>
            <h3 className={s.h}>Read</h3>
            <Link href="/docs/">Mechanism</Link>
            <Link href="/seat/">Take a seat</Link>
            <Link href="/atlas/">Atlas</Link>
            <Link href="/glm-4-7-flash/">Ask GLM-4.7-Flash</Link>
            <Link href="/side-by-side/">Two models side by side</Link>
            <Link href="/embed/">Put GLM on your page</Link>
            <Link href="/run-glm-5-4/">Can you run GLM-5.4?</Link>
            <Link href="/word/">Follow a word to Solana</Link>
            <Link href="/again/">Run an answer again</Link>
            <Link href="/sit/">Sit inside an AI</Link>
            <Link href="/room/">Group chat inside an AI</Link>
            <Link href="/predictable/">How predictable are you?</Link>
            <Link href="/which/">Which seat are you?</Link>
            <Link href="/together/">Your group chat</Link>
            <Link href="/page/">Ask any web page</Link>
            <Link href="/table/">Turn a mess into a table</Link>
            <Link href="/sort/">Sort a list</Link>
            <Link href="/typos/">Fix my typos</Link>
            <Link href="/agents/">Ask your AI</Link>
            <Link href="/models/">Open models</Link>
            <Link href="/repo/">Can GLM-5.2 read your repo?</Link>
            <Link href="/600/">Answer for GLM-5.2</Link>
            <Link href="/fast/">Time your computer</Link>
            <Link href="/cheat/">Try to cheat a Solana program</Link>
            <Link href="/tale/">A storyteller in one Solana program</Link>
            <Link href="/race/">Race the old chamber</Link>
            <Link href="/system-prompt/">Test your system prompt</Link>
            <Link href="/poem/">GLM-5.2 reads a poem</Link>
            <Link href="/shipped/">The first 48 hours</Link>
            <Link href="/record/">Rehearsal record</Link>
          </div>
          <div>
            <h3 className={s.h}>Program</h3>
            <a href={brand.explorer} className="mono" rel="noopener noreferrer" target="_blank">{brand.programId.slice(0, 4)}…{brand.programId.slice(-4)}</a>
            <span>Anchor 1.2, SBPF v3</span>
            <span>On Solana mainnet</span>
            <Link href="/onchain/">Every address we use</Link>
            {brand.mint && <a href={tokenUrl(brand.mint)} className="mono" rel="noopener noreferrer" target="_blank">Token {brand.mint.slice(0, 4)}…{brand.mint.slice(-4)}</a>}
            {brand.npmLive && <a href={brand.npmUrl} rel="noopener noreferrer" target="_blank">npm · {brand.npm}</a>}
            {brand.github && <a href={brand.github} rel="noopener noreferrer" target="_blank">GitHub · quorum-chamber</a>}
          </div>
        </div>
      </div>
    </footer>
  );
}
