// Posts on X carry no links, so whoever comes from one lands on the front page. Its first line leads on to what the post
// was about. Each entry takes over at its hour, so the day's posts need one deploy.
export type Latest = { /** When its post goes out, UTC. */ from: string; text: string; href: string };

/** The newest first. A text has to fit one line of a phone. */
export const LATEST: readonly Latest[] = [
  { from: '2027-01-03T12:00Z', text: 'Hand it a whole novel and ask', href: '/page/' },
  { from: '2027-01-01T16:00Z', text: 'How much of GLM-5.2 could yours hold?', href: '/together/' },
  { from: '2026-12-31T19:50Z', text: 'Every line is public. Read how it works', href: '/docs/' },
  { from: '2026-12-31T16:40Z', text: 'Your words stay on your laptop. Try it', href: '/live/#home' },
  { from: '2026-12-31T16:10Z', text: '32 GB holds 9% of GLM-5.2, gets 49%', href: '/poem/' },
  { from: '2026-12-31T09:40Z', text: 'Sort 100 comments in 8 seconds. Try it', href: '/sort/' },
  { from: '2026-12-30T19:30Z', text: 'Run GLM-5.4 at home: what it takes', href: '/run-glm-5-4/' },
  { from: '2026-12-30T16:00Z', text: '19,200 seats, 19,200 faces. Find yours', href: '/atlas/' },
  { from: '2026-12-30T11:50Z', text: 'How predictable are you? Type a line', href: '/predictable/' },
  { from: '2026-12-30T08:00Z', text: 'Ask your own manuals in plain words', href: '/live/' },
  { from: '2026-12-29T22:40Z', text: 'Seat 418 wakes up for medicine. See it', href: '/atlas/' },
  { from: '2026-12-29T19:25Z', text: 'A table in 13 laps, not 62. Fill one in', href: '/table/' },
  { from: '2026-12-29T17:10Z', text: 'Lie to a Solana program. Get caught', href: '/cheat/' },
  { from: '2026-12-29T14:37Z', text: '60 giants this year. What fits on yours?', href: '/models/' },
  { from: '2026-12-29T08:35Z', text: 'Fix my typos. Don’t rewrite me', href: '/typos/' },
  { from: '2026-12-29T05:05Z', text: 'Does your prompt make the AI dumber?', href: '/system-prompt/' },
  { from: '2026-12-28T23:35Z', text: 'A storyteller in one Solana program', href: '/tale/' },
  { from: '2026-12-28T19:40Z', text: '95% of GLM-5.2 sleeps. See who wakes up', href: '/600/' },
  { from: '2026-12-28T17:01Z', text: 'Fold GLM-5.2’s 19,200 seats yourself', href: '/word/#glm' },
  { from: '2026-12-28T14:10Z', text: 'No server needed. Sit in one AI together', href: '/sit/' },
  { from: '2026-12-28T10:55Z', text: 'Can GLM-5.2 read your whole repo?', href: '/repo/' },
  { from: '2026-12-28T09:30Z', text: 'It starts before you press Ask. Try it', href: '/live/' },
  { from: '2026-12-28T04:58Z', text: 'Faster, and not one word changed', href: '/race/' },
  { from: '2026-12-27T23:20Z', text: 'GLM-5.2 finishes a poem. Watch it write', href: '/poem/' },
  { from: '2026-12-27T19:20Z', text: 'How much of your chat does GLM reread?', href: '/run-glm-5-2/' },
  { from: '2026-12-27T16:00Z', text: '24 laptops could hold GLM-5.2. Yours?', href: '/together/' },
  { from: '2026-12-27T14:00Z', text: 'Got a first question? Ask ours now', href: '/live/' },
  { from: '2026-12-27T12:00Z', text: 'Paste a mess. Get a table', href: '/table/' },
  { from: '2026-12-27T08:02Z', text: 'GLM-5.2’s seats are on Solana. Check it', href: '/word/' },
  { from: '2026-12-27T05:00Z', text: '29 big open models. Which fit yours?', href: '/models/' },
  { from: '2026-12-26T23:57Z', text: 'Ask who runs Apple. Then let it look', href: '/live/' },
  { from: '2026-12-26T21:30Z', text: 'How much memory does your chat take?', href: '/run-glm-5-2/' },
  { from: '2026-12-26T18:30Z', text: 'How many of you could hold GLM-5.2?', href: '/together/' },
  { from: '2026-12-26T15:30Z', text: 'Race us against our own 22.5 seconds', href: '/race/' },
  { from: '2026-12-26T12:30Z', text: 'Take one of the 600 experts of a word', href: '/600/' },
  { from: '2026-12-26T10:20Z', text: 'Put your group chat inside an AI', href: '/room/' },
  { from: '2026-12-26T07:54Z', text: '1.7K+ downloads. Run npx quorumchamber', href: '/seat/' },
  { from: '2026-12-26T06:40Z', text: 'A hundred can ask at once. Be one', href: '/live/' },
  { from: '2026-12-26T03:57Z', text: 'Fit Ling-3.3-flash in your group chat', href: '/run-ling-3-3-flash/' },
  { from: '2026-12-25T23:57Z', text: 'Is your laptop fast enough for GLM-5.2?', href: '/fast/' },
];

export const latestAt = (now: number, all = LATEST): Latest => all.find((x) => Date.parse(x.from) <= now) ?? all[all.length - 1];
