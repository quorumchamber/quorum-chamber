// A conversation as GLM-5.2, GLM-5.4, GLM-4.7-Flash and Ling-3.0-tiny read it: their published chat templates. All but 5.4
// are asked to answer straight away.
import type { Tokenizer } from '../real/tokenizer.ts';

export type Words = Pick<Tokenizer, 'encode' | 'encodeText' | 'stream'>;
/** A function the model asked for, with what it filled in. */
export type Call = { name: string; args: Record<string, unknown> };
/** `calls`: what an answer asked for after its text. A `tool` message is what came back from one. */
export type Turn = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; calls?: Call[] };

/** How one model's template writes a conversation. */
export type Speech = {
  name: string; owner: string;
  /** What its makers write before every conversation. */
  opens?: string;
  /** It writes down what it thinks first, up to `</think>`, and answers after that. */
  thinks: boolean;
  /** An answer nothing was thought before starts with `</think>` alone. */
  bare?: boolean;
  /** It names who speaks between two marks, and every message has a mark at its end. What to do about thinking is written in the first one. */
  named?: boolean;
  /** What it ends its turn with, where that is not GLM's. */
  stops?: number[];
  /** Its template writes down the functions an app offers it, and it calls them in GLM's marks. */
  tools?: true;
};
export const GLM52: Speech = { name: 'GLM-5.2', owner: 'zai-org', thinks: false };
/** Its template always leaves room to think, so it is asked for the least of it. */
export const GLM54: Speech = { name: 'GLM-5.4', owner: 'zai-org', opens: 'Reasoning Effort: Low', thinks: true };

export const FLASH: Speech = { name: 'GLM-4.7-Flash', owner: 'zai-org', thinks: false, bare: true, tools: true };

/** Ends its turn with the mark at the end of a message, or of the text. */
export const LING: Speech = { name: 'Ling-3.0-tiny', owner: 'inclusionAI', thinks: false, named: true, stops: [156895, 156892] };
const NAMES = { system: 'SYSTEM', user: 'HUMAN', assistant: 'ASSISTANT' };

/** GLM ends its turn with any of these: end of text, the user's mark, the mark for something it observed. */
export const GLM_STOPS = [154820, 154827, 154829];

export const mark = (tok: Words, text: string) => {
  const ids = tok.encode(text);
  if (ids.length !== 1) throw new Error(`this model has no mark ${text}`);
  return ids[0];
};

/** The marks a message opens with, which nobody can type. */
export const openers = (tok: Words, speech = GLM52) => new Set((speech.named ? ['<role>'] : ['<|system|>', '<|user|>', '<|assistant|>']).map((m) => mark(tok, m)));

/** The tokens of every conversation that starts with this intro. */
export const introTokens = (tok: Words, intro: string, speech = GLM52) => written(tok, [{ role: 'system', content: intro }], speech);

/** Turns to tokens, up to where the model begins its answer. What people typed stays text, so nobody can write the model's marks into a message. `tools`: the functions an app offers, as it sent them. */
export function chatTokens(tok: Words, turns: Turn[], speech = GLM52, tools: unknown[] = []): number[] {
  const m = (text: string) => mark(tok, text);
  if (tools.length && !speech.tools) throw new Error(`${speech.name} is not asked with tools here`);
  if (speech.named) return [...written(tok, turns, speech), ...opened(tok, 'assistant')];
  return [...written(tok, turns, speech, tools), m('<|assistant|>'), ...(speech.thinks ? ['<think>'] : without(speech)).map(m)];
}

/** A value as the published template writes it: Python's `json.dumps`, which puts a space after every comma and colon. */
export const pyJson = (v: unknown): string =>
  v === null || typeof v !== 'object' ? JSON.stringify(v) ?? 'null'
    : Array.isArray(v) ? `[${v.map(pyJson).join(', ')}]`
    : `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${pyJson(x)}`).join(', ')}}`;

/** What the template tells the model before the functions, between them and after them. Its own marks in that text are marks. */
const TOOLS_OPEN = '\n# Tools\n\nYou may call one or more functions to assist with the user query.\n\nYou are provided with function signatures within <tools></tools> XML tags:\n<tools>\n';
const TOOLS_SHUT = '</tools>\n\nFor each function call, output the function name and arguments within the following XML format:\n';
const CALL_SHAPE = '<tool_call>{function-name}<arg_key>{arg-key-1}</arg_key><arg_value>{arg-value-1}</arg_value><arg_key>{arg-key-2}</arg_key><arg_value>{arg-value-2}</arg_value>...</tool_call>';
const CALL_MARKS = /(<\/?tool_call>|<\/?arg_key>|<\/?arg_value>)/;

/** A piece of a conversation: one of the model's marks, or text, which becomes tokens a run at a time as the published tokenizer reads it. */
type Piece = { mark: string } | { text: string };
const calling = ({ name, args }: Call): Piece[] => [
  { mark: '<tool_call>' }, { text: name },
  ...Object.entries(args).flatMap(([k, v]): Piece[] => [{ mark: '<arg_key>' }, { text: k }, { mark: '</arg_key>' }, { mark: '<arg_value>' }, { text: typeof v === 'string' ? v : pyJson(v) }, { mark: '</arg_value>' }]),
  { mark: '</tool_call>' },
];

function spoken(tok: Words, pieces: Piece[]): number[] {
  const out: number[] = [];
  let run = '';
  for (const p of pieces) {
    if ('text' in p) { run += p.text; continue; }
    if (run) out.push(...tok.encodeText(run));
    run = '';
    out.push(mark(tok, p.mark));
  }
  if (run) out.push(...tok.encodeText(run));
  return out;
}

/** What stands before an answer nothing was thought before. */
const without = (speech: Speech) => (speech.bare ? ['</think>'] : ['<think>', '</think>']);

/** How a named message begins. */
const opened = (tok: Words, role: Exclude<Turn['role'], 'tool'>) => [
  mark(tok, '<role>'), ...tok.encodeText(NAMES[role]), mark(tok, '</role>'), ...(role === 'assistant' ? [...tok.encodeText('\n'), mark(tok, '<think>'), mark(tok, '</think>')] : []),
];

function written(tok: Words, turns: Turn[], speech: Speech, tools: unknown[] = []): number[] {
  if (speech.named) {
    if (turns.some((t) => t.role === 'tool' || t.calls?.length)) throw new Error(`${speech.name} is not asked with tools here`);
    const [first, ...rest] = turns[0]?.role === 'system' ? turns : [{ role: 'system' as const, content: '' }, ...turns], off = 'detailed thinking off';
    return [{ ...first, content: first.content ? `${first.content}\n${off}` : off }, ...rest].flatMap(({ role, content }) => [...opened(tok, role as Exclude<Turn['role'], 'tool'>), ...tok.encodeText(content), mark(tok, '<|role_end|>')]);
  }
  const out: Piece[] = [{ mark: '[gMASK]' }, { mark: '<sop>' }];
  if (speech.opens) out.push({ mark: '<|system|>' }, { text: speech.opens });
  if (tools.length) {
    out.push({ mark: '<|system|>' }, { text: `${TOOLS_OPEN}${tools.map((t) => `${pyJson(t)}\n`).join('')}${TOOLS_SHUT}` });
    out.push(...CALL_SHAPE.split(CALL_MARKS).filter(Boolean).map((p): Piece => (CALL_MARKS.test(p) ? { mark: p } : { text: p })));
  }
  turns.forEach(({ role, content, calls }, i) => {
    if (role === 'tool') {
      if (turns[i - 1]?.role !== 'tool') out.push({ mark: '<|observation|>' });
      out.push({ mark: '<tool_response>' }, { text: content }, { mark: '</tool_response>' });
      return;
    }
    out.push({ mark: `<|${role}|>` });
    if (role === 'assistant') out.push(...without(speech).map((mark) => ({ mark })), { text: content.trim() }, ...(calls ?? []).flatMap(calling));
    else out.push({ text: content });
  });
  return spoken(tok, out);
}
