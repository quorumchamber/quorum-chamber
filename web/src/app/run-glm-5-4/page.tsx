import { runMeta, RunPage } from '@/components/RunPage';
import { command, FILES, FIRST_BUILD, TALK_GB } from '@/lib/athome';
import { PUBLISHED_TB, RUN, WHOLE_GB } from '@/lib/fits';
import { GLM } from '@/lib/glm';

const whole = Math.round(WHOLE_GB), small = FILES['GLM-5.4'].files[0], seats = GLM.seats.toLocaleString('en-US');

export const metadata = runMeta(RUN['5.4']);

const ASKED: [string, string][] = [
  ['How do I run GLM-5.4 locally?', `You need llama.cpp ${FIRST_BUILD} or newer, and main and graphics memory that together hold the file and about ${TALK_GB} GB more. Xylolabs’s smallest file is ${small.gb} GB: ${command('GLM-5.4', small)}. The first run downloads it. With less memory it reads the rest off your disk while it writes. Shardio Labs got 2.65 tokens a second from GLM-5.4 that way on a 16 GB graphics card, with a changed llama.cpp and a file under 2 bits.`],
  ['How much memory does GLM-5.4 need?', `About ${whole} GB packed to 4 bits the way we pack it, the same as GLM-5.2, because every part of it has the same size. Its authors publish it twice, once at ${PUBLISHED_TB} TB and once at about half that. Your conversation comes on top, and takes about a third more room than it did in GLM-5.2.`],
  ['What changed since GLM-5.2, if the size didn’t?', `The way a word goes through it. GLM-5.4 walks 28 of its layers twice, so a word makes ${RUN['5.4'].calls} calls to experts and not ${RUN['5.2'].calls}. The experts kept their places: for every one of GLM-5.2’s ${seats}, the closest match in GLM-5.4 is the one with the same number.`],
  ['Will it run on a laptop or a gaming PC?', `Not all of it at once. A graphics card with 24 GB would hold about 6% of its experts, and a laptop with 64 GB about 17%. Programs that leave the rest on the disk get by with less memory, and then every word waits for the disk.`],
  ['Can several computers share it?', `Yes, because it is made of experts, small networks that don’t need to be in the same place. That is what Quorum is for: every expert is meant to become a seat that somebody’s computer holds, paid for its calls in USDC on Solana. No seats of this model are open yet.`],
  ['Is GLM-5.4 running on Quorum today?', 'Not yet, and its seats aren’t open. On the day its weights were published we got a first word out of it through packed seats, on a rented machine. What you can ask today is OLMoE 7B, a smaller open model split across six of our machines. Its seats are open, and a browser tab is enough to hold them.'],
];

export default function Page() {
  return <RunPage model={RUN['5.4']} asked={ASKED} />;
}
