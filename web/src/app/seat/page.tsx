import { TODAY } from '@/lib/today';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Came } from '@/components/Came';
import { ClaimSeats } from '@/components/ClaimSeats';
import { Early } from '@/components/Early';
import { Footer } from '@/components/Footer';
import { Nav } from '@/components/Nav';
import { Photo } from '@/components/Photo';
import { RealSeat } from '@/components/RealSeat';
import { SeatCalc } from '@/components/SeatCalc';
import { SeatLive } from '@/components/SeatLive';
import { SeatTrial } from '@/components/SeatTrial';
import { Seated } from '@/components/Seated';
import { WalletSeats } from '@/components/WalletSeats';
import { Words } from '@/components/Words';
import { brand, launched } from '@/lib/brand';
import s from './seat.module.css';
import { preview } from '@/lib/preview';

export const metadata: Metadata = {
  title: 'Take a seat | Quorum',
  description: 'How to hold a seat in Quorum: what you need, how many seats your machine can hold, the commands, and how seats are paid in USDC on Solana.',
  ...preview('Hold a seat. Get paid when it answers.', 'Keep a small piece of an open AI model on your computer. Its calls are paid in USDC on Solana. ' + TODAY, '/og-seat.jpg', 'Hold a seat. Get paid when it answers. The headline runs across a close-up of a memory chip.'),
};

const token = brand.ticker ? `$${brand.ticker}` : 'Tokens';

const NEED: [string, string][] = [
  ['Spare memory', 'About 20 MB a seat, kept in RAM. 16 GB free holds around 800 seats.'],
  [token, '1,000 a seat, set in the program. Nothing is locked: the program reads your balance when you claim and each time you are paid.'],
  ['Something that stays on', 'Seats earn only while they answer. An open browser tab can hold them, on a computer or a phone, and so can the node on a machine of its own. Both connect out to a relay, so nothing behind your home router has to be opened.'],
  ['A Solana wallet', 'It holds the tokens and receives the USDC. A separate node key signs on the machine and pays the small network fee on each payout, so the wallet can stay offline.'],
];

type Step = { title: string; body: string; code?: string };

/** Seats claimed with a browser wallet: `quorum join` waits, the wallet signs once, the machine serves. */
const BY_WALLET: Step[] = [
  {
    title: 'Start your machine',
    body: 'Run one command on the machine that will stay on. It makes its own key, prints a link and waits. It is never given your wallet’s key, so nothing it runs can spend from your wallet.',
    code: ['$ quorum join', 'this machine  <machine key>', 'open this where your wallet is:', 'quorumchamber.com/seat/?node=<machine key>'].join('\n'),
  },
  {
    title: 'Claim from your wallet',
    body: 'Open the link where your wallet lives, on this computer or on your phone. Choose how many seats, sign once, and the program writes them on chain against your balance. ' + (brand.nodeDemo
      ? 'Pick the live demo’s model, and your machine reads each seat’s weights once, 12.6 MB, checks them against the chain and keeps half of that. The practice model has 80 very small seats and nobody pays for calls to it yet.'
      : 'A machine of its own holds seats of toy-moe-80 today: 80 small ones that run the whole path, from claim to payout. Seats of the live demo’s model run in a browser tab, and come to the node with its next release.'),
    code: ['# back in the terminal, by itself', 'claimed: 8 seats held by <your wallet>', 'serving 8 seats through relay.quorumchamber.com'].join('\n'),
  },
];

/** The same with a wallet kept in a file. */
const BY_FILE: Step[] = [
  {
    title: 'Claim your seats',
    body: 'The command takes seats of the live demo’s model unless --model 2 asks for the practice one. The claim is written on chain as a bitmap and checked against your balance, and your seats get an address on the relay. The command uses the wallet the Solana command line keeps, or the one you name with --wallet. GLM-5.2 takes the same command with its own number once it is listed.',
    code: [
      '$ quorum claim --seats 0-7',
      'registered <node address> at relay.quorumchamber.com/k/<node key>',
      'holding 8 seats of OLMoE-1B-7B-0125-Instruct',
    ].join('\n'),
  },
  {
    title: 'Send the node key a little SOL',
    body: 'Your first claim makes a node key on this machine and prints its address. That key signs while you serve and pays the network fee on each payout. Your wallet signs once, to claim, and can stay offline after that.',
    code: ['made a node key in ~/.quorum/node.json', 'send <node key> a little SOL: it pays the fee on each payout'].join('\n'),
  },
  {
    title: 'Serve them',
    body: 'Your machine loads its seats into memory, connects out to the relay and answers the floors that call them. Each call carries the asker’s signed tally.',
    code: [
      '$ quorum seat',
      'serving 8 seats through relay.quorumchamber.com',
      'attached: floors reach this seat at relay.quorumchamber.com/k/<node key>',
    ].join('\n'),
  },
];

const STEPS: Step[] = [
  {
    title: 'Hold the token',
    body: `Keep 1,000 ${brand.ticker ? token : 'tokens'} for every seat you want in the wallet you will claim with. They stay in your wallet. Nothing is staked.`,
  },
  {
    title: 'Install the node',
    body: brand.npmLive
      ? 'One command-line tool, quorum, on npm as quorumchamber. Node 22 or newer, on macOS, Linux or Windows. It claims seats, serves them and redeems what they earn. On Windows, type the commands in Command Prompt: PowerShell’s default settings block tools installed with npm.'
      : 'One command-line tool, quorum, published with the launch. It claims seats, serves them and redeems what they earn.',
    code: brand.npmLive ? ['$ npm install -g quorumchamber', '$ quorum --help'].join('\n') : '$ quorum --help',
  },
  ...(brand.joinLive ? BY_WALLET : BY_FILE),
  {
    title: 'Get paid',
    body: 'Every 10 minutes the node redeems the highest tally from each tab. The program checks the signature and your balance, then pays your wallet’s own USDC account.',
    code: ['# printed by the node each time it redeems', 'redeemed $<amount> from <tab>'].join('\n'),
  },
  {
    title: 'See where you sit',
    body: 'Which seats a model has, who holds them and whether each holder still has enough behind them, read from the program.',
    code: '$ quorum atlas',
  },
];

const RULES: [string, string][] = [
  ['Hold to get paid', 'The program checks your balance when you claim and every time money moves to you. Sell below your seat count and those seats are refused payment until you hold enough again or give seats back.'],
  ['The front bench', 'The most-called 5% of seats, 960 for GLM-5.2, need a wallet holding 0.1% of supply. Where several nodes hold one seat, its calls split by holdings.'],
  ['Wrong answers are dropped', 'Floors check seats against a second copy, byte for byte. A seat that answers wrong is dropped on its first checked answer and never paid again.'],
  ['Nothing is slashed', 'Nothing is locked, staked or taken. Your tokens never leave your wallet.'],
];

const FAQ: [string, string][] = [
  ...(brand.mint ? [
    ['Do I have to install anything?', 'No. Claim with “This browser” chosen, and the tab itself answers for your seats while it is open. The quorum command does the same work in the background, for a machine that stays on day and night.'],
    ['Can I hold seats on my phone?', 'Yes, up to 32 of them. Open this page in the browser inside your wallet, Phantom or Solflare, choose how many and sign. The phone reads 12.6 MB a seat once, so do that on Wi-Fi. Then it answers while this page is in front of you, and keeps its own screen on. We ran all of it in Apple’s iPhone simulator, so tell us if your phone does something odd.'],
    ['What if I clear my browser’s data?', 'The key this browser made goes with it, and so does the little SOL it kept for payout fees. Your tokens stay in your wallet and your seats stay on chain: claim again and a new key takes over. Stop here sends that SOL back to your wallet first.'],
  ] as [string, string][] : []),
  ...(brand.mint ? [['Can I use the model myself?', `Yes, and holding a seat puts you first in line. The box where your seats are open shows a base URL and a key, and they go into any app that takes an OpenAI base URL. Each of the 1,024 seats is worth about 840 tokens a day. After that your apps wait in the same line as everyone. The key works while your seats are open and for a day after. On a machine of its own, ${brand.npxLive ? 'quorum key prints the same, and quorum key --friend makes a link that lends part of your share to somebody for a week.' : 'quorum key prints the same from the next release.'}`] as [string, string]] : []),
  ['Do more holders make answers faster?', 'Not a single answer. A word passes through the model’s layers one after another, and each layer’s calls already go out at once. More holders mean more seats covered, spare copies of the busy seats, and more people served at the same time.'],
  ['Can my laptop hold a seat?', `Yes, while it stays on. A seat is about 20 MB of memory, so 8 GB to spare holds around 400. A machine that sleeps is not called, and is not paid while it sleeps.${brand.npxLive ? ' The node keeps a Mac awake by itself, as long as it is plugged in and its lid is open.' : ''}`],
  ['Do I need a GPU?', 'No. A seat is integer arithmetic on a CPU, and the live seats above reply in about 3 ms, network included. A graphics card works too and gives the same bytes. You can time a GLM-5.2 size seat on both further up this page, without installing anything.'],
  ['What does a seat earn?', 'It depends on how often the seat is called and on the price of a call. Today the calls that pay are second looks at the live demo’s work: it answers questions, and reads a book when there are none. We pay for them ourselves, up to $1 a day for everybody together, so for now these are cents at most, and no holder has been paid yet. How many there were is on the live page. We do not estimate earnings.'],
  ['Is GLM-5.2 running today?', 'Not yet. The live chamber runs OLMoE 7B, a smaller model built the same way, on six team machines. The GLM-5.2 seat runtime is the top of the roadmap.'],
  ['What if my machine goes offline?', 'Floors stop calling it, and call another holder of the same seat where there is one. Nothing is taken from you; seats that are away are simply not paid.'],
  ['Do I need a public address or an open port?', 'No. The node opens one connection out to a relay and keeps it open, so a laptop behind a home router can hold seats. The relay only passes bytes: tallies name your node and the program pays your wallet, so the relay cannot take what your seats earn. If your machine has its own public HTTPS address, claim with --endpoint and floors call it directly. Anyone can run another relay with quorum relay.'],
  ...(brand.joinLive ? [['Can I claim with a wallet file instead?', 'Yes. quorum claim --seats 0-7 signs with the wallet the Solana command line keeps, or the one you name with --wallet, and quorum seat serves what it claimed.'] as [string, string]] : []),
  ['What does this page note about me?', 'Totals, not people. It counts how many visitors open the site, ask the demo and reach each step of taking a seat, such as connecting a wallet or signing, and sends only the name of the step. Your wallet’s address is used to read Solana and to tell the demo’s server that you sat down.'],
  ['Is my wallet at risk?', 'The node signs with its own key. Your wallet signs once to claim, and the program pays into your wallet’s own token account.'],
];

function Code({ text }: { text: string }) {
  return (
    <pre className={`code ${s.code}`}>
      <code>
        {text.split('\n').map((line, i) => (
          <span key={i} className={s.line}>
            {line.startsWith('$ ') ? (
              <>
                <span className="p">$ </span>
                {line.slice(2)}
              </>
            ) : line.startsWith('#') ? (
              <span className="c">{line}</span>
            ) : line.startsWith('    ') ? (
              line
            ) : (
              <span className={s.out}>{line}</span>
            )}
          </span>
        ))}
      </code>
    </pre>
  );
}

export default function SeatPage() {
  return (
    <>
      <Came to="seat" />
      <Nav solid hold={brand.mint ? '#claim' : '#steps'} />
      <main className={s.page}>
        <header className={s.head}>
          <Photo name="dram" className={s.photo} />
          <div className="wrap over">
            <p className="kicker">Take a seat</p>
            <h1 className="display" data-r="">
              <Words>Hold a seat.</Words>
              <br />
              <span className="lit"><Words>Get paid when it answers.</Words></span>
            </h1>
            <p className={`lede ${s.lede}`}>
              A seat is one expert of the model, about 20 MB, kept in your machine’s memory. When a question routes through it, your machine computes the answer and is owed USDC for it. {TODAY} The seat is yours to use as well: it comes with a key for your own apps.
            </p>
            <div className={s.ctas}>
              <a href={brand.mint ? '#claim' : '#try'} className="btn btn-primary">{brand.mint ? <><span className={s.byMouse}>Hold a seat in this tab</span><span className={s.byHand}>Hold a seat on this phone</span></> : 'Try a seat here'}</a>
              {brand.mint ? <Link href="/sit/" className="btn btn-ghost">Try one without a wallet</Link> : <a href="#steps" className="btn btn-ghost">Follow the steps</a>}
            </div>
            <p className={s.status}>
              <span className={s.dot} aria-hidden="true" />
              {launched
                ? `${brand.ticker ? token : 'The token'} is live, and 1,000 back each seat. Seats of the model on the live page are open.`
                : 'Seats open with the token. Until then the chamber below runs on six team machines.'}
            </p>
          </div>
        </header>

        <section className={`wrap ${s.block} ${s.filmRow}`}>
          <div className={s.intro}>
            <p className="kicker">In 31 seconds</p>
            <h2 className="display"><Words>Why a seat here</Words> <span className="lit"><Words>is different.</Words></span></h2>
            <p className="lede">GLM-5.2 needs 404 GB, so it is cut into 19,200 seats, each small enough for a browser tab. The seats open today are the live model’s: hold the token, press one button, leave the tab open. Every reply a seat gives is checked byte for byte.</p>
          </div>
          <video className={s.film} src="/guide-31s.mp4" poster="/guide-poster.jpg" controls playsInline preload="none" width={1280} height={720} />
        </section>

        <section className={`wrap ${s.block}`}>
          <div className={s.intro}>
            <p className="kicker">Right now</p>
            <h2 className="display"><Words>This is a seat at work.</Words></h2>
            <p className="lede">The live chamber splits OLMoE 7B into 1,024 seats across six machines. Every row is a machine answering the calls routed to its seats and the vouchers signed to it for them.</p>
          </div>
          <SeatLive />
        </section>

        <section className={`wrap ${s.block}`}>
          <div className={s.intro}>
            <p className="kicker">What you need</p>
            <h2 className="display"><Words>Four things,</Words> <span className="lit"><Words>no GPU.</Words></span></h2>
          </div>
          <ul className={s.need} data-kids="">
            {NEED.map(([title, body], i) => (
              <li key={title}>
                <span className={s.idx}>{String(i + 1).padStart(2, '0')}</span>
                <h3>{title}</h3>
                <p>{body}</p>
              </li>
            ))}
          </ul>
        </section>

        <section id="calc" className={`wrap ${s.block} ${s.calcRow}`}>
          <div className={s.intro}>
            <p className="kicker">Your machine</p>
            <h2 className="display"><Words>How many seats</Words> <span className="lit"><Words>can it hold?</Words></span></h2>
            <p className="lede">Slide to the memory you can spare. The seats, the tokens behind them and your share of GLM-5.2 follow.</p>
          </div>
          <SeatCalc />
        </section>

        <section id="try" className={`wrap ${s.block} ${s.tryRow}`}>
          <SeatTrial />
          <div className={s.intro}>
            <p className="kicker">Try it here</p>
            <h2 className="display"><Words>Run one seat</Words> <span className="lit"><Words>in this tab.</Words></span></h2>
            <p className="lede">Press the button and the computer you are reading this on does the work of a GLM-5.2 seat for a few seconds. If it has a graphics card, that takes a turn too, and has to give the same bytes. Nothing to install, no wallet, and nothing leaves this page.</p>
          </div>
        </section>
        <div className="wrap"><RealSeat /></div>

        {brand.mint && brand.ticker && (
          <section id="wallet" className={`wrap ${s.block}`}>
            <div className={s.intro}>
              <p className="kicker">Your wallet</p>
              <h2 className="display"><Words>See the seats</Words> <span className="lit"><Words>your wallet can back.</Words></span></h2>
              <p className="lede">Every lit dot is a GLM-5.2 seat the balance covers, filled from the outer layer in. You pick the actual seats when you claim.</p>
            </div>
            <WalletSeats mint={brand.mint} ticker={token} />
          </section>
        )}

        {brand.mint && <Early />}
        {brand.mint && brand.ticker && <ClaimSeats mint={brand.mint} ticker={token} />}
        {brand.mint && <div id="seated" className="wrap"><Seated /></div>}

        <section id="steps" className={`wrap ${s.block}`}>
          <div className={s.intro}>
            <p className="kicker">The steps</p>
            <h2 className="display"><Words>From wallet</Words> <span className="lit"><Words>to paid seat.</Words></span></h2>
            {brand.mint && <p className="lede">This is the way for a machine that stays on day and night. To start now, with nothing to install, <a href="#claim">hold your seats in this tab</a>.</p>}
          </div>
          <ol className={s.steps}>
            {STEPS.map((st, i) => (
              <li key={st.title} className={s.step} data-r="">
                <span className={s.num}>{String(i + 1).padStart(2, '0')}</span>
                <div className={s.stepText}>
                  <h3>{st.title}</h3>
                  <p>{st.body}</p>
                </div>
                {st.code ? <Code text={st.code} /> : <div className={s.noCode} aria-hidden="true" />}
              </li>
            ))}
          </ol>
          <p className={s.after}>
            Output lines are examples; your addresses and amounts will differ. <Link href="/atlas/">Open the atlas</Link> to see the seat map, or <Link href="/docs/">read how seats are paid</Link>.
          </p>
        </section>

        <section className={`wrap ${s.block}`}>
          <div className={s.intro}>
            <p className="kicker">The rules</p>
            <h2 className="display"><Words>Written in</Words> <span className="lit"><Words>the program.</Words></span></h2>
          </div>
          <div className={s.rules} data-kids="">
            {RULES.map(([title, body]) => (
              <div key={title} className="panel">
                <h3>{title}</h3>
                <p>{body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className={`wrap ${s.block} ${s.faqRow}`}>
          <div className={s.intro}>
            <p className="kicker">Questions</p>
            <h2 className="display"><Words>Before you</Words> <span className="lit"><Words>sit down.</Words></span></h2>
          </div>
          <div className={s.faq}>
            {FAQ.map(([q, a]) => (
              <details key={q}>
                <summary>{q}</summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className={`wrap ${s.close}`}>
          <h2 className="display"><Words>Watch seats work</Words> <span className="lit"><Words>before you hold one.</Words></span></h2>
          <div className={s.ctas}>
            <Link href="/live/" className="btn btn-primary">Ask the live chamber</Link>
            <Link href="/docs/" className="btn btn-ghost">Read how it works</Link>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
