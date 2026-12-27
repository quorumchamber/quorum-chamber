// A button for the bookmarks bar: pressed while somebody writes on any web page, it opens /typos/ with the words of that text box,
// and the ones put right go back into the box they came from. Nothing is installed, and nothing is read before the press. The words
// travel in the new window's name, which only that window can see, and come back as a message only that page can read.

const MARK = 'quorum-typos:';
/** Letters taken at most. */
export const MOST_TAKEN = 8000;
/** What came along: the text, where from, and the number the way back is known by. No number: it was only marked, there is no box. */
export type Brought = { text: string; origin: string; id: number };
/** The letters from `from` to `to` were `was` and become `now`. */
export type Back = [from: number, to: number, was: string, now: string];

/** What runs on the other page. `S`: this site, `M`: how the window's name begins, `N`: letters at most. It is turned into text, so it uses nothing from outside. */
function press(S: string, M: string, N: number) {
  type Field = HTMLTextAreaElement;
  let e = document.activeElement as HTMLElement | null;
  // The box may lie in a frame of the same site, or inside a component.
  for (let i: Element | null | undefined; e; e = i as HTMLElement) {
    try { i = e.shadowRoot?.activeElement ?? (e as HTMLIFrameElement).contentDocument?.activeElement; } catch { i = null; }
    if (!i) break;
  }
  const field = !!e && (e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && /^(text|search)$/.test((e as unknown as HTMLInputElement).type))), rich = !field && !!e?.isContentEditable, d = e?.ownerDocument ?? document;
  /** The words of a box with formatting, and where each piece of them stands. What somebody else wrote, quoted under a mail, is left out. */
  const read = () => {
    const all: [Text, number][] = [], w = d.createTreeWalker(e!, 5, (x) => (x.nodeType === 1 && (x as Element).matches('.gmail_quote,blockquote[type=cite],[contenteditable=false],script,style') ? 2 : 1));
    let t = '';
    for (let x; (x = w.nextNode()); ) {
      if (x.nodeType === 3) { all.push([x as Text, t.length]); t += (x as Text).data; }
      else if (t && !/\n$/.test(t) && !/^(A|B|I|U|S|EM|STRONG|SPAN|FONT|CODE|MARK|SMALL|SUB|SUP)$/.test((x as Element).tagName)) t += '\n';
    }
    return { t, all };
  };
  const text = (field ? (e as Field).value : rich ? read().t : String(getSelection())).slice(0, N);
  // Draft.js loses its place in Firefox when something else writes into it. There the words are only marked.
  const id = field || (rich && !(/Firefox/.test(navigator.userAgent) && e!.closest('.public-DraftEditor-content'))) ? Date.now() : 0;
  if (!text.trim()) return alert('Click into the box you are writing in, or mark some words. Then press this again.');
  const to = open(`${S}/typos/?from`, M + JSON.stringify([text, location.origin, id]));
  if (!to) return alert('Your browser kept the window with the typos from opening. Allow it for this site and press again.');
  const plain = (s: string) => s.replace(/\s+/g, ' ').trim(), wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const hear = async (m: MessageEvent) => {
    if (m.origin !== S || m.data?.typos !== id) return;
    removeEventListener('message', hear);
    (m.source as Window).postMessage({ typos: id }, S);
    for (let i = 0; document.hidden && i < 100; i++) await wait(100);
    window.focus(); e!.focus();
    // Last to first, so that nothing moves that is still to be changed.
    for (const [a, b, was, now] of m.data.back as [number, number, string, string][]) {
      if (field) {
        const f = e as Field;
        if (f.value.slice(a, b) !== was) continue;
        f.setSelectionRange(a, b);
        if (d.execCommand(now ? 'insertText' : 'delete', false, now)) continue;
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(f), 'value')!.set!.call(f, f.value.slice(0, a) + now + f.value.slice(b));
        f.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        const { t, all } = read();
        if (t.slice(a, b) !== was || !all.length) continue;
        const at = (k: number, end: boolean): [Text, number] => { let c = all[0]; for (const x of all) if (end ? x[1] < k : x[1] <= k) c = x; return [c[0], Math.min(k - c[1], c[0].length)]; };
        const [x, i] = at(a, false), [y, j] = at(b, b > a);
        d.getSelection()!.setBaseAndExtent(x, i, y, j);
        // Editors that keep their own idea of what is selected hear of it a moment later.
        await wait(40);
        d.execCommand(now ? 'insertText' : 'delete', false, now);
        await wait(40);
        if (plain(read().t) !== plain(t.slice(0, a) + now + t.slice(b))) {
          d.execCommand('undo');
          return alert('This box didn’t take the change the way it should, so nothing more was changed. Press again and copy the text instead.');
        }
      }
    }
  };
  addEventListener('message', hear);
}

/** The address of the button. */
export const penButton = (site: string) => `javascript:${encodeURIComponent(`(${press})(${JSON.stringify(site)},${JSON.stringify(MARK)},${MOST_TAKEN})`)}`;

/** What the window was given, if it was. `null`: nothing. */
export function brought(name: string): Brought | null {
  if (!name.startsWith(MARK)) return null;
  try {
    const [text, origin, id] = JSON.parse(name.slice(MARK.length)) as unknown[];
    if (typeof text !== 'string' || typeof origin !== 'string' || typeof id !== 'number' || !text.trim()) return null;
    // The last word may have been cut.
    return { text: text.length < MOST_TAKEN ? text : text.slice(0, MOST_TAKEN).replace(/\S*$/, ''), origin, id };
  } catch { return null; }
}

/** What to change in the box, last to first: a missing word brings its blank, one too many takes one along. */
export const backTo = (text: string, fixes: readonly { from: number; to: number; now: string }[]): Back[] =>
  [...fixes].sort((a, b) => b.from - a.from).map(({ from, to, now }) => { const end = !now && /\s/.test(text[to] ?? '') ? to + 1 : to; return [from, end, text.slice(from, end), from === to ? `${now} ` : now]; });
