// A list put into kinds: what the lines of a text are, what is asked, and the formula for a spreadsheet.

export const MOST_KINDS = 8, NAME = 40;
/** Lines the page takes, and how many of them go to the floor at a time. */
export const MOST_LINES = 300, AT_ONCE = 100;
const LINE = 400;
/** Under this the model was torn between two kinds. In our own 300 lines half of its 16 mistakes were among the 24 below it. */
export const SURE = 0.8;

/** Lists to begin with. The first one is on the page the way it came out (data/sort.json). */
export const TRIES: readonly { name: string; kinds: readonly string[]; lines: readonly string[] }[] = [
  { name: 'Replies', kinds: ['question', 'praise', 'complaint', 'spam'], lines: ['this is actually insane, great work', 'how do I run this on a mac?', 'DM me for 10x followers fast', 'been broken for me since yesterday’s update', 'does it work with python 3.13?', 'check my pinned post for free airdrop', 'finally someone built this, love it', 'why does it need so much memory?', 'the docs are a mess, I gave up after an hour', 'I promote projects, reply for rates', 'shipped this to my team today and everyone’s happy', 'what’s the license?', 'slow, buggy and it ate my files', 'earn $500 daily working from home, link in bio', 'beautiful design, seriously', 'can I self host it?', 'third time it logs me out today, so annoying', 'follow me and I follow back instantly', 'the new version is so much faster, thank you', 'is there a dark mode?', 'worst support I’ve dealt with', 'you guys nailed it', 'where can I find the changelog?', 'WIN an iPhone now, click here'] },
  { name: 'Inbox', kinds: ['meeting', 'invoice', 'delivery', 'newsletter'], lines: ['Can we move Thursday’s call to 3 pm?', 'Payment of $310 is due by the 15th', 'Your parcel is out with the driver', 'This week: five recipes and our spring picks', 'Agenda for tomorrow attached', 'Reminder: bill 8841 is still unpaid', 'We missed you, collect your package at the post office', 'Ten things we loved reading in March', 'Are you free for a quick chat on Monday?', 'Please find attached the bill for November', 'Your order has shipped', 'New on the blog: how we built our garden shed', 'Room 4 is booked for the team at ten', 'Amount owed: 95 euros, thank you', 'Driver left the box with your neighbor', 'You’re getting this because you subscribed to our monthly letter'] },
  { name: 'To do', kinds: ['work', 'home', 'health', 'money'], lines: ['Send the slides to Priya before the meeting', 'Water the plants', 'Book the dentist', 'Pay the electricity bill', 'Finish the quarterly report', 'Fix the dripping tap in the bathroom', 'Refill my allergy prescription', 'Cancel the streaming subscription I don’t use', 'Review Tom’s pull request', 'Vacuum under the couch', 'Go for a 5k run', 'Move $200 into savings', 'Prepare questions for Thursday’s interview', 'Change the bed sheets', 'Schedule the yearly blood test', 'File the tax return'] },
  { name: 'Hotel reviews', kinds: ['cleaning', 'noise', 'staff', 'price'], lines: ['There was hair in the sink when we arrived', 'Someone was drilling above us at seven in the morning', 'The lady at the desk remembered my name all week', 'Eighteen euros for a small orange juice, really?', 'Dust on every shelf', 'You can hear every word from next door', 'Porter carried all five bags and refused a tip', 'Same room was half as much on another site', 'Sheets had stains on them', 'The bar plays loud music until three', 'Night manager was rude to my mother', 'Cheapest room I’ve found in this part of town', 'Carpet smells like old shoes', 'Trucks go by under the window all night', 'They sent a waiter up with soup when I was ill', 'Parking costs more than the room'] },
];

/** A line of the list: where it stands in the text, and what is asked about it, without the dash or the number in front. */
export type Line = { readonly from: number; readonly to: number; readonly text: string };
export function linesOf(text: string): Line[] {
  const all: Line[] = [];
  let at = 0;
  for (const row of text.split('\n')) {
    const lead = /^\s*(?:[-*•–]\s+|\d{1,3}[.)]\s+|\[[ xX]?\]\s*)*/.exec(row)![0].length, said = row.slice(lead).trimEnd();
    if (said.trim() && all.length < MOST_LINES) all.push({ from: at + lead, to: at + lead + said.length, text: said });
    at += row.length + 1;
  }
  return all;
}

/** The names that count: no empty ones, and none twice whatever their capitals. `at`: the tray each belongs to. */
export function kindsOf(names: readonly string[]): { names: string[]; at: number[] } {
  const got: string[] = [], at: number[] = [];
  names.forEach((n, i) => { const k = n.replace(/\s+/g, ' ').trim(); if (k && !got.some((g) => g.toLowerCase() === k.toLowerCase())) { got.push(k); at.push(i); } });
  return { names: got, at };
}

/** What the model is shown, the same words as in node/src/real/sort.ts. */
export const asking = (kinds: readonly string[]) => ({
  ask: `Sort each line into one of: ${kinds.join(', ')}.`,
  reply: [...kinds, ...[...kinds].reverse()].map((k) => `Text: something about ${k}\nKind: ${k}\n`).join('') + 'Text: ',
});

export type Said = { kind: number; sure: number };
type Ask = (body: { kinds: string[]; lines: string[] }, on: { queue(d: { position: number }): void; line(d: { i: number; kind: number | null; sure?: number }): void; done(): void }) => Promise<void>;
/** Asks for a hundred lines at a time, one hundred after the other. */
export async function sortAll(lines: readonly string[], kinds: string[], ask: Ask, say: (i: number, s: Said) => void, wait: (position: number) => void) {
  for (let at = 0; at < lines.length; at += AT_ONCE) {
    let whole = false;
    await ask({ kinds, lines: lines.slice(at, at + AT_ONCE).map((l) => l.slice(0, LINE)) }, {
      queue: (d) => wait(d.position),
      line: (d) => { if (d.kind !== null) say(at + d.i, { kind: d.kind, sure: d.sure ?? 1 }); },
      done: () => { whole = true; },
    });
    if (!whole) throw new Error('cut short');
  }
}

const URL_ = 'https://quorumchamber.com/v1/sort', js = (v: unknown) => JSON.stringify(v);
/** The same list from somewhere else, with these kinds. */
export const CODE: Record<string, (kinds: readonly string[]) => string> = {
  'Google Sheets': (kinds) => `// Extensions > Apps Script, paste, save. Then in a cell:
// =KIND(A2:A101, ${js(kinds.join(', '))})
function KIND(cells, kinds) {
  const lines = [].concat(cells).map((row) => String([].concat(row)[0]));
  const answer = UrlFetchApp.fetch('${URL_}', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ kinds: kinds.split(','), lines, stream: false }),
  });
  return JSON.parse(answer).lines.map((line) => [line.kind]);
}`,
  Python: (kinds) => `import json, urllib.request

kinds = ${js(kinds)}
lines = open("lines.txt").read().splitlines()[:100]

ask = urllib.request.Request(
    "${URL_}",
    json.dumps({"kinds": kinds, "lines": lines, "stream": False}).encode(),
    {"content-type": "application/json", "user-agent": "my-app"},
)
for line, said in zip(lines, json.load(urllib.request.urlopen(ask))["lines"]):
    print(said["kind"], said.get("sure"), line, sep="\\t")`,
  Terminal: (kinds) => `curl ${URL_} -H 'content-type: application/json' -d '${js({ kinds, lines: ['Where is my parcel?', 'Love it, thank you!'], stream: false }).replaceAll("'", "'\\''")}'`,
};
