import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noMadeUp } from '../src/real/madeUp.ts';

const CA = '7V97mtgrdBbbU22zY2msogjCH7UZ9e2iKhzPSZuzwQRM';
/** The answer in pieces of every size, the way tokens cut it. */
const said = (text: string, given = '') => {
  const all = [1, 2, 3, 5, 9].map((n) => { const say = noMadeUp(() => given); return (text.match(new RegExp(`[^]{1,${n}}`, 'g')) ?? []).map(say).join(''); });
  assert.equal(new Set(all).size, 1);
  return all[0];
};

test('an address nobody gave the model stops before a wallet would take it', () => {
  assert.equal(said(`Send it to ${CA}, please.`), `Send it to ${CA.slice(0, 23)}…, please.`);
  assert.equal(said('It is 0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97.'), 'It is 0x4838B106FCe9647Bdf1E7….');
  assert.equal(said('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'), 'bc1qar0srrr7xfkvy5l643l…');
  assert.equal(said(`${CA} and ${CA}`), `${CA.slice(0, 23)}… and ${CA.slice(0, 23)}…`);
});
test('an address it was given is repeated whole, and one that turns away from it is cut there', () => {
  assert.equal(said(`Yes, ${CA}.`, `Is ${CA} right?`), `Yes, ${CA}.`);
  const off = `${CA.slice(0, 40)}zzzz`;
  assert.equal(said(off, `Is ${CA} right?`), `${CA.slice(0, 40)}…`);
});
test('words, names in code, numbers and hashes are left alone', () => {
  for (const t of ['Pneumonoultramicroscopicsilicovolcanoconiosis has 45 letters.', 'const getUserAccountBalanceById2 = async (userAccountIdentifier) => 1;', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', '1000000000000000000000000000000', '\ud55c\uad6d\uc5b4\ub85c \ub2f5\ud569\ub2c8\ub2e4. \uc548\ub155\ud558\uc138\uc694.', 'https://quorumchamber.com/live/', 'thisIsAVeryLongFunctionNameForTheWeb()'])
    assert.equal(said(t), t);
});
