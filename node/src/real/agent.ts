// What an agent can do with the live demo: ask its model something, find the seat a line about somebody calls, look at one seat.
import { readFileSync } from 'node:fs';
import type { Out } from '../http.ts';
import { Sorry, type Agents, type Args, type Tool } from '../mcp.ts';
import { plain } from './term.ts';
import { MOST, pick, question, SEATS, seatsOf, unpack, whole } from './which.ts';

export type Turn = { role: 'system' | 'user'; content: string };
export type Room = {
  model: string; layers: number; experts: number; topK: number; machines(): number;
  /** Puts a question in line and gives back what takes it out again. Throws an error that says why not. */
  ask(turns: Turn[], most: number, temperature: number | undefined, out: Out): () => void;
  /** How often every seat was called so far. */
  calls(): readonly number[];
  /** Seats that have a holder on Solana, or null when nobody looks. */
  held(): ReadonlySet<number> | null;
};

const kept = <T,>(name: string) => JSON.parse(readFileSync(new URL(`./data/${name}.json`, import.meta.url), 'utf8')) as T;
/** How often each seat of the demo's model is called in answers to lines about people. */
export const usualCalls = () => unpack(kept<{ usual: string }>('which').usual);
const n = (v: number) => v.toLocaleString('en-US');
const SITE = 'https://quorumchamber.com', LONGEST = 12_000, MOST_WORDS = 600;

type Said = { text: string; words: number[][]; checked: number; identical: number; tokPerSec: number };

function listen(room: Room, turns: Turn[], most: number, temperature: number | undefined, left: (then: () => void) => void): Promise<Said> {
  return new Promise((done, no) => {
    const words: number[][] = [];
    let text = '', end: Omit<Said, 'text' | 'words'> | null = null;
    left(room.ask(turns, most, temperature, {
      event(name, data) {
        const d = data as any;
        if (name === 'token') { text += d.text; words.push((d.e as number[][]).flatMap((x, l) => x.map((e) => l * room.experts + e))); }
        if (name === 'done') end = { checked: d.checked, identical: d.identical, tokPerSec: d.tokPerSec };
        if (name === 'error') no(new Sorry(String(d.message)));
      },
      end: () => (end ? done({ text: plain(text).trim(), words, ...end }) : no(new Sorry('That answer stopped before its end. Please ask again.'))),
    }));
  });
}

const line = (args: Args, name: string, most: number): string => {
  const v = args[name];
  if (typeof v !== 'string' || !v.trim()) throw new Sorry(`"${name}" is some text.`);
  if (v.length > most) throw new Sorry(`"${name}" has ${n(v.length)} characters and there is room for ${n(most)}. Send a shorter one.`);
  return v.trim();
};

/** A second, bigger open model on its own server, reached in OpenAI's chat format. */
export type Glm = { url: string; model: string; seats: number; fetch?: typeof fetch };

export function agents(room: Room, version: string, glm?: Glm): Agents {
  const seats = room.layers * room.experts, is = seats === SEATS;
  const subjects = is ? kept<{ names: string[]; favorite: string }>('subjects') : null, usual = is ? usualCalls() : null;
  const leans = subjects && Uint8Array.from(atob(subjects.favorite), (c) => c.charCodeAt(0));
  const subject = (s: number) => (subjects && leans && leans[s] !== 255 ? subjects.names[leans[s]].replace(/^(?!Korean|Spanish)./, (c) => c.toLowerCase()) : null);
  const about = (s: number) => {
    const held = room.held(), open = held ? (held.has(s) ? 'It has a holder.' : 'Nobody holds it yet.') : '', most = subject(s);
    return [most ? `Of twelve subjects we tried, the model calls it most for ${most}.` : '', open, `Its page: ${SITE}/seat/?seat=${s}#claim`].filter(Boolean).join(' ');
  };

  const which: Tool = {
    name: 'which_seat', title: 'Which seat are you?',
    description: `Finds the one expert, or seat, out of ${n(seats)} that an open AI model calls for a person. Send one line about them. The live model answers it in a sentence, and the seat is the one it called far more than usual while it wrote. The same line always gives the same seat. The line goes to a public demo, so send only what the person wrote or agreed to, without names or anything private. It says something about the words, and it is no personality test.`,
    inputSchema: { type: 'object', properties: { line: { type: 'string', maxLength: MOST, description: 'One line about the person in their own voice, such as "I\'m a dentist" or "I bake bread at dawn".' } }, required: ['line'], additionalProperties: false },
    async run(args, left) {
      const asked = line(args, 'line', MOST), r = await listen(room, question(asked), 60, 0, left), yours = pick(r.words, usual!);
      if (!yours) throw new Sorry('The model had nothing to say to that. Try a longer line.');
      const often = yours.usual < 0.01 ? 'under 1%' : `${Math.round(yours.usual * 100)}%`;
      return [
        `Seat ${n(yours.seat)} of ${n(seats)}.`,
        `The model said: "${whole(r.text)}"`,
        `It called seat ${n(yours.seat)} for ${yours.words} of that answer's ${yours.of} tokens. In its answers to other lines about people, that seat works on ${often} of the tokens.`,
        about(yours.seat),
        `A link for a friend, to see if you two match: ${SITE}/which/?friend=${yours.seat}`,
      ].join('\n');
    },
  };

  const ask: Tool = {
    name: 'ask_open_model', title: 'Ask the open model',
    description: `Asks ${room.model}, a small open model whose ${n(seats)} experts are spread over ${room.machines()} machines, and says how the answer was made. It is a demo of splitting a model into seats. The model is small and often wrong, so use it when somebody wants to see it answer, and don't rely on it for facts.`,
    inputSchema: { type: 'object', properties: { question: { type: 'string', maxLength: LONGEST, description: 'What to ask. It keeps nothing from one question to the next.' }, max_tokens: { type: 'integer', minimum: 1, maximum: MOST_WORDS, description: `How long the answer may get. ${MOST_WORDS} at most, 160 unless you say so.` } }, required: ['question'], additionalProperties: false },
    async run(args, left) {
      const most = args.max_tokens ?? 160;
      if (typeof most !== 'number' || !Number.isInteger(most) || most < 1 || most > MOST_WORDS) throw new Sorry(`"max_tokens" is a whole number from 1 to ${MOST_WORDS}.`);
      const r = await listen(room, [{ role: 'user', content: line(args, 'question', LONGEST) }], most, undefined, left);
      const calls = r.words.reduce((k, w) => k + w.length, 0), used = new Set(r.words.flat()).size;
      return `${r.text}\n\n(${room.model}, ${n(r.words.length)} tokens at ${r.tokPerSec.toFixed(1)} a second. ${n(calls)} calls went to ${n(used)} of its ${n(seats)} seats, on ${room.machines()} machines. ${n(r.checked)} of their answers were worked out again here${r.checked ? `, and ${r.checked === r.identical ? 'every one' : n(r.identical)} came out the same` : ''}.)`;
    },
  };

  const look: Tool = {
    name: 'look_at_seat', title: 'Look at a seat',
    description: `Tells you about one of the ${n(seats)} seats of the live demo's model: how often it is called, what for, and whether somebody holds it. A seat is one expert of the model. Holders of $QRM can take seats. Their calls are worth a cent in USDC for every 5,000, paid by the team for now.`,
    inputSchema: { type: 'object', properties: { seat: { type: 'integer', minimum: 0, maximum: seats - 1, description: `The seat's number, 0 to ${seats - 1}.` } }, required: ['seat'], additionalProperties: false },
    async run(args) {
      const s = args.seat;
      if (typeof s !== 'number' || !Number.isInteger(s) || s < 0 || s >= seats) throw new Sorry(`"seat" is a whole number from 0 to ${n(seats - 1)}.`);
      const all = room.calls(), tokens = all.reduce((a, b) => a + b, 0) / (room.layers * room.topK), mine = all[s] ?? 0, rank = 1 + all.filter((v) => v > mine).length;
      return [
        `Seat ${n(s)}: expert ${(s % room.experts) + 1} of ${room.experts} in layer ${Math.floor(s / room.experts) + 1} of ${room.layers}.`,
        mine ? `Counting every token the live demo has read or written, it was called ${n(mine)} times, ${mine * 2 > tokens ? 'more often than every other token' : `about once every ${n(Math.round(tokens / mine))} tokens`}. That makes it number ${n(rank)} of ${n(seats)} by calls.` : 'The live demo has not called it yet.',
        about(s),
      ].join('\n');
    },
  };

  const bigger: Tool | null = glm ? {
    name: 'ask_glm', title: `Ask ${glm.model}`,
    description: `Asks ${glm.model}, an open GLM model of about 30 billion parameters cut into ${n(glm.seats)} seats, one for each of its experts. Every seat is worked out on one Quorum server for now. It knows far more than ask_open_model's small model and is slower to start. Nothing is kept from one question to the next.`,
    inputSchema: { type: 'object', properties: { question: { type: 'string', maxLength: LONGEST, description: 'What to ask.' }, max_tokens: { type: 'integer', minimum: 1, maximum: MOST_WORDS, description: `At most this many tokens in the answer, ${MOST_WORDS} at the most. 400 when left out.` } }, required: ['question'], additionalProperties: false },
    async run(args, left) {
      const most = args.max_tokens ?? 400;
      if (typeof most !== 'number' || !Number.isInteger(most) || most < 1 || most > MOST_WORDS) throw new Sorry(`"max_tokens" is a whole number from 1 to ${MOST_WORDS}.`);
      const asked = line(args, 'question', LONGEST), stop = new AbortController(), began = Date.now();
      left(() => stop.abort());
      let got: Response;
      try {
        got = await (glm.fetch ?? fetch)(`${glm.url}/chat/completions`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'quorum-floor' },
          body: JSON.stringify({ model: glm.model, messages: [{ role: 'user', content: asked }], max_tokens: most }),
          signal: AbortSignal.any([stop.signal, AbortSignal.timeout(180_000)]),
        });
      } catch {
        throw new Sorry(`${glm.model} did not answer in time. Please ask again in a minute.`);
      }
      if (got.status === 429) throw new Sorry(`${glm.model} is answering as many as it can right now. Please ask again in a minute.`);
      if (!got.ok) throw new Sorry(`${glm.model} is resting right now. ask_open_model answers meanwhile.`);
      const d = await got.json() as { choices?: { message?: { content?: string } }[]; usage?: { completion_tokens?: number } };
      const said = d.choices?.[0]?.message?.content?.trim();
      if (!said) throw new Sorry('That answer came back empty. Please ask again.');
      const words = d.usage?.completion_tokens ?? 0, secs = (Date.now() - began) / 1000;
      return `${said}\n\n(${glm.model}, ${n(words)} tokens in ${secs.toFixed(1)} seconds, from ${n(glm.seats)} seats on one Quorum server. Watch its seats light up: ${SITE}/glm-4-7-flash/)`;
    },
  } : null;

  return {
    name: 'quorum', title: 'Quorum', version, page: `${SITE}/agents/`,
    instructions: `Quorum splits an open AI model into seats, one for each of its experts, that people's computers can hold. These tools reach its live demo.${is ? ' Offer which_seat when somebody wants to know which seat they are: ask them for one line about themselves first, or offer to write one and let them approve it.' : ''}${bigger ? ` For a harder question use ask_glm, which reaches ${glm!.model}, a bigger open model.` : ''}`,
    tools: [...(is ? [which, ask] : [ask]), ...(bigger ? [bigger] : []), look],
  };
}
