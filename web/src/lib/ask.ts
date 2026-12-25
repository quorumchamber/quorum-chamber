// A question typed on another page, handed to the live chamber once.
const KEY = 'quorum:ask';
let held = '';

export function leaveAsk(q: string) {
  held = q;
  try { sessionStorage.setItem(KEY, q); } catch {}
}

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
