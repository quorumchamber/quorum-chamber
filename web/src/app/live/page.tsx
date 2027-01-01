import type { Metadata } from 'next';
import { CallIt } from '@/components/CallIt';
import { Came } from '@/components/Came';
import { Footer } from '@/components/Footer';
import { FriendSeats } from '@/components/FriendSeats';
import { Nav } from '@/components/Nav';
import { RealChamber } from '@/components/RealChamber';
import { Words } from '@/components/Words';
import s from './live.module.css';
import { preview } from '@/lib/preview';

export const metadata: Metadata = {
  title: 'Live chamber | Quorum',
  description: 'A real mixture-of-experts model split across six machines. Ask it anything, watch which experts answer each word, and check that six machines give the same bits as one.',
  ...preview('Six computers. One AI. Ask it anything.', 'A real open model, split across six of our computers. Ask a question and watch which of its 1,024 experts write each word.', '/og-live.jpg', 'Six computers. One AI. Ask it anything. Beside it, the 1,024 experts of the live model lit up by a real answer.'),
};

const OFFLINE = `# once, while online: copy the model files (Apache-2.0, about 14 GB)
huggingface-cli download allenai/OLMoE-1B-7B-0125-Instruct \\
  --revision b89a7c4bc24fb9e55ce2543c9458ce0ca5c4650e --local-dir ./olmoe

# unplug the room. On each of six seat machines (2 GB of memory each):
QUORUM_WEIGHTS_DIR=./olmoe QUORUM_SEATS=band:0/6 QUORUM_LABEL=seat-1 \\
  pnpm exec tsx src/real/serve.ts seat          # band:1/6 on the next, and so on

# on the floor machine:
QUORUM_WEIGHTS_DIR=./olmoe \\
QUORUM_SEAT_URLS=http://10.0.0.11:10000,http://10.0.0.12:10000,http://10.0.0.13:10000,\\
http://10.0.0.14:10000,http://10.0.0.15:10000,http://10.0.0.16:10000 \\
  pnpm exec tsx src/real/serve.ts floor         # chat at http://<floor>:10000/v1/chat`;

export default function LivePage() {
  return (
    <>
      <Came to="live" />
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r="">
              <Words>A real model, split across six machines.</Words>
              <br />
              <span className="lit"><Words>Ask it anything.</Words></span>
            </h1>
            <p className="lede">
              OLMoE 7B has 1,024 experts, held by six machines. <span className={s.more}>Each word of your answer calls 128 of them over the network. Then put one in your own browser and watch which of your words it works on.</span>
            </p>
          </header>

          <FriendSeats />
          <RealChamber />

          <CallIt />

          <section className={s.offline}>
            <div>
              <h2 className="display">No internet in the room.</h2>
              <p className="lede">
                Nothing in a chat needs the internet. The floor and the seats talk over the local network, every voucher is signed and checked on the spot, and the tab waits for the chain until someone reconnects. Weights come from a folder instead of the Hub; nothing else changes.
              </p>
              <ul className={s.facts}>
                <li><b>Inference</b>Floor and seat machines only. No outside model, no outside API.</li>
                <li><b>Checking</b>The floor recomputes two experts in every layer from its own copy and compares bytes.</li>
                <li><b>Paying</b>Ed25519 vouchers signed by the session key, verified by each seat before it answers past its credit.</li>
                <li><b>Settling</b>Later, on Solana, once the room is back online. Not shown on this page.</li>
              </ul>
            </div>
            <pre className={s.code}><code>{OFFLINE}</code></pre>
          </section>

          <section className={s.honest}>
            <h2 className="display">What is real here, and what comes next.</h2>
            <div className={s.cols}>
              <div>
                <h3>Real today</h3>
                <ul>
                  <li>The model: OLMoE-1B-7B-0125-Instruct by Ai2, Apache-2.0, at a pinned revision. Weights are quantised to 8-bit integers so every machine computes the same bits.</li>
                  <li>Six separate machines in Oregon, 2 GB of memory each. None of them holds the whole model.</li>
                  <li>A seventh machine, the floor, holds the words, attention and the gate that picks experts. Every expert answer crosses the network to reach it.</li>
                  <li>The floor checks 32 of the 1,024 seats against its own copy on every token.</li>
                  <li>One machine holding all 1,024 experts produced the same three fingerprints as the six-machine chamber.</li>
                  <li>A seat you put in your tab does the same math in your browser. Our machines answer first, and the page compares the two.</li>
                  <li>Seats of this same model are open to holders on Solana. While a holder’s seat is on, its calls are computed there again after our machine answered, and we pay for it.</li>
                </ul>
              </div>
              <div>
                <h3>Next</h3>
                <ul>
                  <li>GLM-5.2: the same split with 19,200 seats instead of 1,024, and many more machines.</li>
                  <li>Holders who answer first, instead of looking again after machines run by the team.</li>
                  <li>Answers paid for by the people who ask. Today the six machines’ vouchers are signed and checked but not paid out, and holders are paid by us.</li>
                </ul>
              </div>
            </div>
          </section>
        </div>
      </main>
      <Footer />
    </>
  );
}
