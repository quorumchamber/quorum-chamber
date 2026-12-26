// For a button that puts a seat in this tab: what the seat needs besides itself is on its way before the press.
const go = () => void import('./bring').then((b) => b.getReady(), () => {});
export const nearSeat = { onPointerEnter: go, onPointerDown: go, onFocus: go };
