import { brand } from './brand';

export const LAUNCH = '2026-12-22T14:35:00Z';

/** What came out after launch, oldest first. Only things a visitor can open: every line links to where it is. */
export const SHIPPED: { at: string; title: string; proof: string; href: string }[] = [
  { at: '2026-12-22T14:57Z', title: 'Paste a wallet, see its seats', proof: 'The seats any holder could back in GLM-5.2, read from the chain in your browser', href: '/seat/#wallet' },
  { at: '2026-12-22T15:33Z', title: 'Node 0.1.4', proof: 'Claim a seat and start answering with two short commands', href: brand.npmUrl },
  { at: '2026-12-22T20:21Z', title: 'GLM-5.2 says its first word through seats', proof: '6,000 calls to 3,781 different seats, and out came “members”', href: '/#road' },
  { at: '2026-12-22T20:44Z', title: 'A GLM-5.2 seat under a millisecond', proof: '0.92 ms a call on one core of a MacBook', href: '/seat/#try' },
  { at: '2026-12-22T20:55Z', title: 'All 19,200 seats on one map', proof: 'Each with the fingerprint of its weights and how closely it matches the original', href: '/atlas/' },
  { at: '2026-12-22T21:01Z', title: 'A faster relay', proof: 'Calls to machines at home travel as raw bytes, in a third of the time', href: '/docs/' },
  { at: '2026-12-22T22:07Z', title: 'Two lines to switch your app', proof: 'The live model answers in OpenAI’s format', href: '/live/#api' },
  { at: '2026-12-23T01:21Z', title: 'Node 0.1.5', proof: 'Your wallet signs once in the browser, and its key never touches the node', href: brand.npmUrl },
  { at: '2026-12-23T01:26Z', title: 'Four conversations at once', proof: 'Four people can ask the live model at the same moment', href: '/live/' },
  { at: '2026-12-23T06:38Z', title: 'Words that come back together', proof: 'The model tries a few ahead and keeps the ones it agrees with', href: '/live/' },
  { at: '2026-12-23T10:23Z', title: 'Make a real GLM-5.2 seat in a tab', proof: '75.5 MB of open weights in, a 20.1 MB seat out, checked against its fingerprint', href: '/seat/#real' },
  { at: '2026-12-23T11:36Z', title: 'Seats in a browser tab', proof: 'One signature, nothing to install', href: '/seat/#claim' },
  { at: '2026-12-23T12:37Z', title: '1,024 seats open to holders', proof: 'They work a quarter of the live model’s calls again, and we pay for it', href: '/seat/#seated' },
  { at: '2026-12-23T13:29Z', title: 'Ask from the front page', proof: 'The question goes straight to the live model', href: '/' },
  { at: '2026-12-23T16:00Z', title: 'Qwen3 30B says its first sentence', proof: '3,472 different experts, packed the way a holder would keep them', href: '/#road' },
  { at: '2026-12-23T16:12Z', title: 'The first outside holder sits down', proof: '64 seats, 121 answers, all 121 the same as ours', href: '/seat/#seated' },
  { at: '2026-12-23T18:36Z', title: 'GLM-5.4 says its first word', proof: 'Hours after its weights opened, through seats cut the same way', href: '/#road' },
  { at: '2026-12-23T22:38Z', title: 'GLM-5.4 on the map', proof: 'All 19,200 experts kept the seat they had in GLM-5.2', href: '/atlas/#glm-5.4' },
  { at: '2026-12-24T01:06Z', title: 'Node 0.1.6', proof: 'A terminal holds seats of the live model and checks every one it downloads', href: brand.npmUrl },
  { at: '2026-12-24T02:30Z', title: 'What each seat gets called for', proof: '12 subjects across 1,024 seats, from code to medicine', href: '/atlas/#live' },
  { at: '2026-12-24T06:08Z', title: 'A seat on your graphics card', proof: 'The same bytes as the processor, tried from the page', href: '/seat/#try' },
  { at: '2026-12-24T07:39Z', title: '28 big open models to one scale', proof: 'Every one released this year, a dot for each expert', href: '/models/' },
  { at: '2026-12-24T08:33Z', title: 'Every seat in one row', proof: 'All 1,024 have been called, and each one shows how often', href: '/atlas/#live' },
  { at: '2026-12-24T09:04Z', title: 'Send some seats home', proof: 'Empty a tenth of the room, or half, and ask the live model again', href: '/live/' },
  { at: '2026-12-24T09:49Z', title: 'Ask from a terminal', proof: 'One curl, and 1,024 seats light up while it answers', href: '/live/#api' },
  { at: '2026-12-24T12:18Z', title: 'A book for the quiet hours', proof: 'The live model reads A Christmas Carol between questions, so a seat that is on has work', href: '/live/' },
  { at: '2026-12-24T13:14Z', title: 'GLM-5.2 reads a poem', proof: '20 of 21 words and commas guessed through seats, as many as the original got', href: '/poem/' },
];

/** Whole hours after launch. */
export const hour = (at: string) => Math.floor((Date.parse(at) - Date.parse(LAUNCH)) / 3_600_000);
