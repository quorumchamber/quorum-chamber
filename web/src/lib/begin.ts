// An answer begun on one page and read on another: the front page's box starts it, and /live/ takes it over.
import { chat, FLOOR, getStatus } from './floor.ts';
import { newId } from './readEarly.ts';
import { askingPass } from './seatPass.ts';
import { Soon } from './soon.ts';

/** How long an answer in the live chamber may be, in tokens: a page. */
export const A_PAGE = 400;

export const newSoon = () => new Soon(newId(), chat, (id) => void fetch(`${FLOOR}/v1/go`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }).catch(() => {}));

let left: Soon | null = null;
export function leaveSoon(s: Soon) { left = s; }
export function takeSoon(): Soon | null { const s = left; left = null; return s; }

let can: Promise<boolean> | null = null;
/** Whether the floor begins answers early. Whoever has a seat goes first with every question, and it counts for the seat, so theirs waits for Ask. */
export const mayBeginHere = () => (can ??= Promise.all([getStatus(), askingPass()]).then(([st, pass]) => !!st.soon && st.phase === 'ready' && !pass, () => { can = null; return false; }));
