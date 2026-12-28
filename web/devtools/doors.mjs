// A link with somebody's number in it, /predictable/58/, /which/926/, /sit/402/, /600/17/ or /fast/13/, has to show that number when it is pasted into a chat or a post.
// Whatever draws the preview reads only the page's head, so each number gets a page that is nothing but a head and sends people on to the real one.
// Runs at the end of `pnpm build`. The pictures are made beforehand by devtools/door-pictures.mjs.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SITE = 'https://quorumchamber.com';
/** Which expert of its layer each of the 600 is (node/proof/word-600.json). */
const EXPERTS = JSON.parse(readFileSync(new URL('../src/data/six.json', import.meta.url), 'utf8')), layer = (n) => 3 + Math.floor(n / 8);
/** The book the live model reads out loud. */
const READS = JSON.parse(readFileSync(new URL('../src/data/book.json', import.meta.url), 'utf8'));
/** The same as onDial in src/lib/pace.ts: the time a link of /fast/ stands for. */
export const onDial = (n) => (n === 0 ? 'under 0.01' : n < 100 ? (n / 100).toFixed(2) : n < 190 ? (1 + (n - 100) / 10).toFixed(1) : 'over 10');
export const DOORS = [
  { page: 'predictable', count: 101, asks: 'beat', title: (n) => `${n}% predictable. And you?`, about: 'That’s how much of one sentence an open AI saw coming. Write one it can’t.', alt: (n) => `${n}% predictable. A page of a hundred words drawn as bars, with ${n} of them in color.` },
  { page: 'which', count: 1024, asks: 'friend', title: (n) => `I’m seat ${n.toLocaleString('en-US')}. Which one are you?`, about: 'Write one line about yourself. An open AI made of 1,024 small experts reads it live and shows you the one your line calls.', alt: (n) => `A ring of 1,024 dots, one for each expert of an open AI, with a line to number ${n.toLocaleString('en-US')}.` },
  { page: 'sit', count: 1024, asks: 'by', title: (n) => `I sat in seat ${n.toLocaleString('en-US')} of an AI. Sit next to me?`, about: `It’s reading ${READS.title} out loud. Press one button and your browser works on the words. No wallet, nothing to install.`, alt: (n) => `The 1,024 seats of an open AI as dots, with seat ${n.toLocaleString('en-US')} lit up.` },
  { page: '600', count: 600, asks: 'after', title: (n) => `I ran expert ${EXPERTS[n]} of GLM-5.2’s layer ${layer(n)}. Take the next one?`, about: 'GLM-5.2 asked 600 of its experts for one word. Visitors’ browsers are answering all 600 again, one each. No wallet, nothing to install.', alt: (n) => `The 600 experts GLM-5.2 asked for one word as cells, a column for each layer, with expert ${EXPERTS[n]} of layer ${layer(n)} in white.` },
  { page: 'fast', count: 191, asks: 'than', title: (n) => `${onDial(n)} seconds for the experts of one GLM-5.2 word. And yours?`, about: 'GLM-5.2 makes 600 calls to its experts for every word it writes. See how long your computer or phone needs for that many. Three seconds, nothing to download.', alt: (n) => `${onDial(n)} seconds, above a strip of 600 squares, one for each call.` },
];

export const door = ({ page, asks, title, about, alt }, n) => head({ path: `/${page}/${n}/`, to: `/${page}/?${asks}=${n}`, picture: `${SITE}/doors/${page}/${n}.webp`, title: title(n), about, alt: alt(n) });

/** `carry`: what stands after the # goes along. */
function head({ path, to, picture, title, about, alt, carry = '' }) {
  const meta = [['property', 'og:type', 'website'], ['property', 'og:site_name', 'Quorum'], ['property', 'og:url', `${SITE}${path}`], ['property', 'og:title', title], ['property', 'og:description', about], ['property', 'og:image', picture], ['property', 'og:image:type', picture.endsWith('.webp') ? 'image/webp' : 'image/jpeg'], ['property', 'og:image:width', 1200], ['property', 'og:image:height', 630], ['property', 'og:image:alt', alt],
    ['name', 'twitter:card', 'summary_large_image'], ['name', 'twitter:title', title], ['name', 'twitter:description', about], ['name', 'twitter:image', picture], ['name', 'twitter:image:alt', alt], ['name', 'description', about], ['name', 'robots', 'noindex'], ['name', 'viewport', 'width=device-width, initial-scale=1']];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${meta.map(([k, a, v]) => `<meta ${k}="${a}" content="${v}">`).join('')}<script>location.replace(${JSON.stringify(to)}${carry})</script><style>body{background:#05080e;font:18px system-ui;padding:3rem}a{color:#edf1f7}</style></head><body><a href="${to}">${title}</a></body></html>`;
}

/** The link a holder gives a friend: what it lends stands after the #, and goes along to the live page. */
const LENT = { path: '/live/friend/', to: '/live/', picture: `${SITE}/og-friend.jpg`, title: 'A friend saved you a seat at an open AI.', about: 'Ask it anything. You go ahead of the line, on their seats, with no wallet and nothing to install.', alt: 'A friend saved you a seat at an open AI. Beside it, the model’s 1,024 seats with a few of them lit.', carry: '+location.hash' };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = new URL('../out/', import.meta.url);
  let made = 0;
  for (const d of DOORS) for (let n = 0; n < d.count; n++) {
    if (!existsSync(new URL(`doors/${d.page}/${n}.webp`, out))) throw new Error(`no picture for /${d.page}/${n}/`);
    const dir = new URL(`${d.page}/${n}/`, out);
    mkdirSync(dir, { recursive: true });
    writeFileSync(new URL('index.html', dir), door(d, n));
    made++;
  }
  mkdirSync(new URL('live/friend/', out), { recursive: true });
  writeFileSync(new URL('live/friend/index.html', out), head(LENT));
  console.log(`${made + 1} doors`);
}
