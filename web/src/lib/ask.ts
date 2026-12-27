// A question typed on another page, handed to the live chamber once.
const KEY = 'quorum:ask';
let held = '';

export function leaveAsk(q: string) {
  held = q;
  try { sessionStorage.setItem(KEY, q); } catch {}
}

/** Letters from which a pasted text is something to ask about, and no message by itself. The same as in grab.ts, which this page has no use for. */
export const A_TEXT = 1_200;
// A long text pasted into the front page's one line. It is kept nowhere but in this tab's memory.
let text = '';
export const leaveText = (t: string) => { text = t; };
export const takeText = () => { const t = text; text = ''; return t; };

// The documents of a code project, brought from /repo/ to be asked about. In this tab's memory only, like the text above.
export type Project = { title: string; /** Where they are from, as it is said on the page. */ host: string; text: string };
let project: Project | null = null;
export const leaveProject = (p: Project) => { project = p; };
export const takeProject = () => { const p = project; project = null; return p; };

// A seat picked on another page: its "Take seat" is the press, so the seat's page doesn't ask for a second one.
const SEAT = 'quorum:seat';
export function leaveSeat(id: number) { try { sessionStorage.setItem(SEAT, String(id)); } catch {} }
export function takeSeat(): number | null {
  try { const v = sessionStorage.getItem(SEAT); sessionStorage.removeItem(SEAT); return v !== null && /^\d{1,4}$/.test(v) ? Number(v) : null; } catch { return null; }
}

export function takeAsk(): string {
  let q = held;
  held = '';
  try { q ||= sessionStorage.getItem(KEY) ?? ''; sessionStorage.removeItem(KEY); } catch {}
  return q.slice(0, 1200);
}
