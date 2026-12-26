import type { Metadata } from 'next';
import { Asked } from '@/components/Asked';
import { Together } from '@/components/Together';
import { fits, LING, LING_PARAMS, percent } from '@/lib/fits';
import { preview } from '@/lib/preview';

const whole = Math.round(LING.wholeGB), seats = LING.seats.toLocaleString('en-US'), calls = LING.rows * LING.topK, inExperts = (LING.seats * 3 * 4096 * 1280) / LING_PARAMS, computers = fits(16, LING).computers;
const ABOUT = `Ling-3.3-flash takes about ${whole} GB of memory at 4 bits. Add your friends’ computers and see how much of it your group chat could hold, or run one of its ${seats} experts in your browser.`;

export const metadata: Metadata = {
  title: 'Run Ling-3.3-flash at home: memory, files and a group chat that could hold it | Quorum',
  description: ABOUT,
  ...preview('Could your group chat hold Ling-3.3-flash?', ABOUT, '/og-ling.jpg', `Could your group chat hold Ling-3.3-flash? A wheel of ${seats} dots, one for each of its experts, with a colored slice for every computer in the group.`),
};

// The files and what they were measured at: the card of Xylolabs/Ling-3.3-flash-GGUF, read 2026-12-26.
const ASKED: [string, string][] = [
  ['How much memory does Ling-3.3-flash need?', `About ${whole} GB if it’s packed to 4 bits the way we pack GLM-5.2, and your conversation comes on top. Its makers publish it at 567 GB. Xylolabs already offers packed files from 194 GB to 406 GB on Hugging Face.`],
  ['Does it run in llama.cpp?', 'Not in the official version yet. Xylolabs, who packed those files, say it refuses them because it doesn’t know this model’s sparse attention, and they keep a branch of llama.cpp that reads them. The steps are on their Hugging Face page. For servers, its makers’ guide uses SGLang on eight H200 or B200 cards.'],
  ['How much does it lose when it’s packed smaller?', 'Xylolabs measured how often each file picks the same next word as the original in a chat: 93% at 337 GB, 91% at 278 GB and 86% at 194 GB. The smaller the file, the more often it goes its own way.'],
  ['Will it run on a laptop?', `Not all of it. With 16 GB you could keep about ${percent(fits(16, LING).share)} of its experts, and with 64 GB about ${percent(fits(64, LING).share)}. It takes ${computers} computers with 16 GB to have the whole model in memory. To see one of its experts work, press the button on this page: it’s a 16 MB download.`],
  ['What is it made of?', `72 layers. All but the first four carry 512 experts, which makes ${seats}, and ${percent(inExperts)} of the model’s parameters are in them. A word calls 8 experts in each of those layers, so ${calls} of them, one in ${LING.per / LING.topK}. The other ${(LING.seats - calls).toLocaleString('en-US')} wait for the next one.`],
  ['Can several computers share it?', 'It has the shape for it: an expert is a small network of its own, and at 4 bits one of them is small enough to send by email. Quorum runs a smaller open model that way today, with every expert on a seat that somebody’s computer can hold. We haven’t run Ling-3.3-flash.'],
  ['Is it free?', 'Yes. The weights are on Hugging Face under the MIT license, for companies too.'],
];

export default function Page() {
  return <Together of="ling"><Asked asked={ASKED} /></Together>;
}
