// The button that brings a text box to /typos/ and its words back. How it behaves on real pages and editors: web/devtools/pen/try.cjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { backTo, brought, MOST_TAKEN, penButton } from '../../web/src/lib/pen.ts';
import { mended } from '../../web/src/lib/typos.ts';

test('the button is one address, and takes what is in the box to the page', async () => {
  const at = penButton('https://quorumchamber.com');
  assert.ok(at.startsWith('javascript:') && !/\s/.test(at) && at.length < 6000);
  const did: { to?: string; name?: string; said?: string; hear?: (m: object) => Promise<void> } = {}, box = { tagName: 'TEXTAREA', value: 'I beleive you.\nthe the end', focus() {}, setSelectionRange(a: number, b: number) { this.at = [a, b]; }, at: [0, 0], ownerDocument: null as unknown };
  const d = { activeElement: box, hidden: false, execCommand: (_: string, __: boolean, now: string) => { box.value = box.value.slice(0, box.at[0]) + now + box.value.slice(box.at[1]); return true; } };
  box.ownerDocument = d;
  const w: Record<string, unknown> = { document: d, location: { origin: 'https://example.org' }, navigator: { userAgent: 'x' }, getSelection: () => '', open: (to: string, name: string) => { Object.assign(did, { to, name }); return {}; }, alert: (s: string) => { did.said = s; }, addEventListener: (_: string, f: typeof did.hear) => { did.hear = f; }, removeEventListener: () => { did.hear = undefined; }, setTimeout, Date, JSON, String, Object, Math, __name: (f: unknown) => f };
  w.window = { focus() {} };
  vm.runInNewContext(decodeURIComponent(at.slice(11)), w);
  const got = brought(did.name!)!;
  assert.deepEqual([did.to, got.text, got.origin], ['https://quorumchamber.com/typos/?from', box.value, 'https://example.org']);
  // Only our page is heard, and only about this box.
  const back = backTo(got.text, [{ from: 2, to: 9, now: 'believe' }, { from: 19, to: 22, now: '' }]), told: object[] = [], source = { postMessage: (m: object) => told.push(m) }, hear = did.hear!;
  await hear({ origin: 'https://evil.example', data: { typos: got.id, back }, source }); await hear({ origin: 'https://quorumchamber.com', data: { typos: 1, back }, source });
  assert.equal(box.value, got.text);
  await hear({ origin: 'https://quorumchamber.com', data: { typos: got.id, back }, source });
  assert.equal(box.value, 'I believe you.\nthe end');
  assert.deepEqual([told.length, did.hear], [1, undefined]);
});

test('a window with another name, or a broken one, brings nothing, and a long text ends at a word', () => {
  for (const n of ['', 'main', 'quorum:["a","b","c",0]', 'quorum-typos:', 'quorum-typos:{}', 'quorum-typos:["a"]', 'quorum-typos:[" ","https://x.org",1]']) assert.equal(brought(n), null, n);
  const long = brought(`quorum-typos:${JSON.stringify(['word '.repeat(3000).slice(0, MOST_TAKEN - 2) + 'wo', 'https://x.org', 0])}`)!;
  assert.ok(long.text.length < MOST_TAKEN && /word $/.test(long.text));
});

test('what goes back makes the same text as the copy', () => {
  const text = 'He sat in in garden, their.', fixes = [{ from: 21, to: 26, now: 'there' }, { from: 10, to: 12, now: '' }, { from: 13, to: 13, now: 'the' }], back = backTo(text, fixes);
  assert.deepEqual(back.map((b) => b[0]), [21, 13, 10]);
  assert.equal(back.reduce((t, [a, b, was, now]) => { assert.equal(t.slice(a, b), was); return t.slice(0, a) + now + t.slice(b); }, text), mended(text, fixes));
});
