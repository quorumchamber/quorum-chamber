// A text with its typos marked: which of its sentences were read already, where the marks stand, and the text put right.

export const MOST_LETTERS = 4000;

/** Texts to begin with. The first one is on the page the way it came out (data/typos.json). */
export const TRIES: readonly { name: string; text: string }[] = [
  { name: 'A letter', text: 'Hi Marta,\n\nthe heating is brocken again. I recieved your note about the new boiler but nobody came on Tuesday. Its 14 degrees in here and I’m writing this in my winter coat. Could you send somebody befor the weekend? I’m home all day on Friday and the dog is only loud, not dangerous. Also, there is something living behind the kitchen wall and I beleive it’s bigger then a mouse.\n\nThanks,\nJonas' },
  { name: 'A review', text: 'I’ve been comming to this diner since I was six. The pancakes are to big, the coffee is to strong and the waitress calls everybody honey. They changed the menue last year and I nearly cried, but the old one is back. If your ever in town, sit at the counter and order the number four. You wont regret it, trust me.' },
  { name: 'To the boss', text: 'Hey Sam, I wont be in tomorrow. My daughter has a feaver and I was up with her untill five. The slides are done, they’re in the shared folder, page nine still needs a number from Priya. Can you present them insted of me? Just don’t read them out loud, everybody hates that. I’ll have my phone on incase something burns.' },
];

/** What belongs in a sentence in place of the letters from `from` to `to` of it. Both the same: something is missing there. */
export type Fix = { readonly from: number; readonly to: number; readonly now: string; readonly sure: number };
export type Sentence = { readonly from: number; readonly to: number; readonly text: string };

/** The sentences of a text, cut where the floor cuts them (node/src/real/typos.ts). */
export function sentencesOf(text: string): Sentence[] {
  const plain = text.replace(/[’‘]/g, "'").replace(/[“”]/g, '"'), all: Sentence[] = [];
  let from = -1, to = -1, n = 0;
  const over = () => { if (n) all.push({ from, to, text: text.slice(from, to) }); n = 0; };
  for (const m of plain.matchAll(/\S+/g)) {
    if (n && /\n\s*\n|\n\s*[-*•\d]/.test(plain.slice(to, m.index) + m[0][0])) over();
    if (!n) from = m.index;
    to = m.index + m[0].length;
    if (++n >= 80 || /[.!?…:]["')\]]*$/.test(m[0])) over();
  }
  over();
  return all;
}
/** Whether somebody may still be writing it: it is the last one and nothing closes it. */
export const isOpen = (text: string, s: Sentence) => s.to === text.trimEnd().length && !/[.!?…:]["'”’)\]]*$/.test(s.text);

/** Sentences that go to the floor in one text, and where each one starts in it. */
export function batches(some: readonly string[]): { text: string; at: number[]; of: string[] }[] {
  const all: { text: string; at: number[]; of: string[] }[] = [];
  for (const s of new Set(some)) {
    if (s.length > MOST_LETTERS) continue;
    let b = all.at(-1);
    if (!b || b.text.length + s.length + 2 > MOST_LETTERS) all.push((b = { text: '', at: [], of: [] }));
    b.text += b.text ? '\n\n' : '';
    b.at.push(b.text.length); b.of.push(s);
    b.text += s;
  }
  return all;
}

type Told = { fix(d: Fix): void; part(d: { from: number; to: number }): void; done(): void };
/** Has some sentences read, and says of each one what is wrong with it as soon as the floor is through with it. */
export async function readAll(some: readonly string[], ask: (text: string, on: Told) => Promise<void>, say: (sentence: string, fixes: Fix[]) => void) {
  for (const b of batches(some)) {
    const got = b.of.map(() => [] as Fix[]), of = (at: number) => b.at.findLastIndex((a) => a <= at);
    let whole = false;
    await ask(b.text, {
      fix: (d) => { const i = of(d.from); got[i].push({ ...d, from: d.from - b.at[i], to: d.to - b.at[i] }); },
      part: (d) => { const i = of(d.from); say(b.of[i], got[i].sort((x, y) => x.from - y.from)); },
      done: () => { whole = true; },
    });
    if (!whole) throw new Error('cut short');
  }
}

/** The text with these put right. */
export const mended = (text: string, fixes: readonly { from: number; to: number; now: string }[]) =>
  [...fixes].sort((a, b) => b.from - a.from).reduce((t, f) => t.slice(0, f.from) + f.now + (f.from === f.to ? ' ' : '') + t.slice(!f.now && t[f.to] === ' ' ? f.to + 1 : f.to), text);

const API = 'https://quorumchamber.com/v1/typos', TERMINAL = 'https://quorumchamber.com/ask/typos';
export const CODE: Record<string, string> = {
  'Mac terminal': `# Copy a text, type fix, paste.\n# It goes to our floor: no secrets.\nfix() {\n  t=$(pbpaste | curl -sfT - ${TERMINAL}) &&\n    printf %s "$t" | pbcopy && echo "$t"\n}`,
  'A file': `# What was wrong crossed out, what is right in green\ncurl -T letter.txt "${TERMINAL}?show"\n\n# Only the text, put right\ncurl -sfT letter.txt ${TERMINAL} > better.txt`,
  Python: `import requests\n\nr = requests.post("${API}", json={\n    "text": "I beleive its bigger then a mouse.",\n    "stream": False,\n}).json()\n\nprint(r["text"])\nfor f in r["fixes"]:\n    print(f["was"], "->", f["now"], f["sure"])`,
  JavaScript: `const r = await fetch("${API}", {\n  method: "POST",\n  body: JSON.stringify({ text: "I beleive its bigger then a mouse.", stream: false }),\n}).then((r) => r.json());\n\nconsole.log(r.text, r.fixes);`,
};
