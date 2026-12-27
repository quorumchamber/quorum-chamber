// An answer begun on one page and read on another: the front page's box starts it, and /live/ takes it over.
import { chat, getStatus, post, type Status } from './floor.ts';
import { withWork, workOut } from './pencil.ts';
import { newId } from './readEarly.ts';
import { askingPass } from './seatPass.ts';
import { Soon } from './soon.ts';

/** How long an answer in the live chamber may be, in tokens: a page. */
export const A_PAGE = 400;

/** The first question of a talk, the way it is sent. With something worked out for it there is one thing to say, so no dice. */
export const firstAsk = (text: string) => { const q = text.trim(), work = workOut(q); return { messages: [{ role: 'user' as const, content: withWork(q, work) }], maxTokens: A_PAGE, temperature: work ? 0 : undefined }; };

export const newSoon = () => new Soon(newId(), chat, (id) => void post('/v1/go', { id }).catch(() => {}));

let left: Soon | null = null, seen: Status | null = null;
export function leaveSoon(s: Soon) { left = s; }
/** With what the floor said of itself on the page before, so nothing has to be asked again first. */
export function takeSoon(): { soon: Soon; status: Status | null } | null { const s = left; left = null; return s && { soon: s, status: seen }; }

/** The same without one. */
export const seenHere = () => seen;

let can: Promise<boolean> | null = null;
/** Whether the floor begins answers early. Whoever has a seat goes first with every question, and it counts for the seat, so theirs waits for Ask. */
export const mayBeginHere = () => (can ??= Promise.all([getStatus(), askingPass()]).then(([st, pass]) => { seen = st; return !!st.soon && st.phase === 'ready' && !pass; }, () => { can = null; return false; }));
