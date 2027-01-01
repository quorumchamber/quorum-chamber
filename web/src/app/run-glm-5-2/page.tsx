import { runMeta, RunPage } from '@/components/RunPage';
import { command, FILES, TALK_GB } from '@/lib/athome';
import { PUBLISHED_TB, RUN, WHOLE_GB, WORD_GB } from '@/lib/fits';
import { GLM } from '@/lib/glm';

const whole = Math.round(WHOLE_GB), small = FILES['GLM-5.2'].files[0], seats = GLM.seats.toLocaleString('en-US');

export const metadata = runMeta(RUN['5.2']);

const ASKED: [string, string][] = [
  ['How do I run GLM-5.2 locally?', `You need llama.cpp, and main and graphics memory that together hold the file and about ${TALK_GB} GB more. Unsloth’s smallest file is ${small.gb} GB: ${command('GLM-5.2', small)}. The first run downloads it. With less memory it reads the rest off your disk while it writes. Shardio Labs got 2.65 tokens a second from GLM-5.4 that way on a 16 GB graphics card, with a changed llama.cpp and a file under 2 bits.`],
  ['How much memory does GLM-5.2 need?', `About ${whole} GB packed to 4 bits the way we pack it: ${seats} experts of about ${GLM.expertMB} MB each, and ${GLM.floorGB} GB that every word goes through. The files its authors published come to ${PUBLISHED_TB} TB. Other ways of packing it come out bigger or smaller.`],
  ['Can I run GLM-5.2 on a laptop?', 'Not all of it at once, unless your laptop has more memory than any we know of. Some programs leave most of the model on the disk and fetch experts as a word needs them. That gets by with less memory and is a lot slower.'],
  ['Why can it be split at all?', `Because it is made of experts, small networks that sit side by side in ${GLM.sparse} of its layers. One word calls ${GLM.sparse * GLM.topK} of the ${seats}, about ${WORD_GB.toFixed(0)} GB worth. The others do nothing for that word, so they don’t have to be on the same computer.`],
  ['What does Quorum do with that?', 'It makes every expert a seat that somebody’s computer can hold. The plan is that holders of the token keep a few seats each, answer when a word calls them, and are paid for the calls in USDC on Solana. GLM-5.2’s seats are listed on Solana and open to claim.'],
  ['Is GLM-5.2 running on Quorum today?', 'Not yet. Its seats are open to claim on Solana, held ahead of the floor that will call them. What you can ask today is OLMoE 7B, a smaller open model built the same way, split across six of our machines. Its seats are open, and a browser tab is enough to hold them.'],
];

export default function Page() {
  return <RunPage model={RUN['5.2']} asked={ASKED} />;
}
