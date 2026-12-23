// What a tab with seats says while it is behind others, and what it keeps to itself.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

// Loaded by address, because the site is compiled under its own rules.
type Seen = { at: string; calls: bigint; paid: bigint; wallet: string; seats: number[] };
const { news, quiet, follow, QUIET_MS } = (await import(new URL('../../web/src/lib/tell.ts', import.meta.url).href)) as {
  news: (was: Seen, is: Seen) => { title: string; body: string } | null;
  quiet: (seats: number) => { title: string; body: string };
  follow: (s: { get: () => Seen; watch: (f: () => void) => () => void }) => () => void;
  QUIET_MS: number;
};

const W = '4cGuJkyY2oTRi1CJ4uKZerFntMHLSNMctLiKK2qw4DRU', open: Seen = { at: 'open', calls: 0n, paid: 0n, wallet: W, seats: [1, 2] };

test('the first call and every payout are told once, with the sum that landed', () => {
  assert.match(news(open, { ...open, calls: 3n })!.title, /first call/);
  assert.equal(news({ ...open, calls: 3n }, { ...open, calls: 9n }), null);
  const paid = news({ ...open, calls: 9n, paid: 20_000n }, { ...open, calls: 9n, paid: 31_234n })!;
  assert.equal(paid.title, '$0.0112 landed in your wallet');
  assert.equal(paid.body, '4cGu…4DRU has been paid $0.0312 for its seats so far.');
  assert.equal(news({ ...open, paid: 0n }, { ...open, paid: 10_000n })!.title, '$0.01 landed in your wallet');
});

test('what the chain already knew when the tab opened is not news', () => {
  assert.equal(news({ ...open, at: 'connecting' }, { ...open, calls: 121n, paid: 50_000n }), null);
  assert.equal(news({ ...open, wallet: 'other' }, { ...open, paid: 50_000n }), null);
  assert.equal(quiet(1).title, 'Your seat went quiet');
  assert.equal(quiet(1024).title, 'Your 1,024 seats went quiet');
});

test('a line that is gone for a moment is not worth a word, one that stays gone is', () => {
  const said: string[] = [], g = globalThis as Record<string, unknown>, had = { n: g.Notification, l: g.localStorage, w: g.window };
  g.Notification = class { static permission = 'granted'; constructor(title: string) { said.push(title); } close() {} };
  g.localStorage = { getItem: () => '1', setItem: () => {} };
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let now = open, tellAll = () => {};
    const stop = follow({ get: () => now, watch: (f) => { tellAll = f; return () => {}; } }), go = (more: Partial<Seen>) => { now = { ...now, ...more }; tellAll(); };
    go({ at: 'connecting' }); mock.timers.tick(QUIET_MS - 1); go({ at: 'open' }); mock.timers.tick(QUIET_MS);
    assert.deepEqual(said, []);
    go({ at: 'connecting' }); mock.timers.tick(QUIET_MS);
    assert.deepEqual(said, ['Your 2 seats went quiet']);
    go({ at: 'open' }); go({ calls: 1n });
    assert.equal(said.length, 2);
    go({ at: 'connecting' }); stop(); mock.timers.tick(QUIET_MS);
    assert.equal(said.length, 2, 'nothing after it stops');
  } finally {
    mock.timers.reset();
    Object.assign(g, { Notification: had.n, localStorage: had.l });
  }
});
