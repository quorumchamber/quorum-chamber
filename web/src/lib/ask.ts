// A question typed on another page, handed to the live chamber once.
const KEY = 'quorum:ask';
let held = '';

export function leaveAsk(q: string) {
  held = q;
  try { sessionStorage.setItem(KEY, q); } catch {}
}

export function takeAsk(): string {
  let q = held;
  held = '';
  try { q ||= sessionStorage.getItem(KEY) ?? ''; sessionStorage.removeItem(KEY); } catch {}
  return q.slice(0, 1200);
}
