// A link with somebody's number in it, /predictable/58/, /which/926/ or /sit/402/, has to show that number when it is pasted into a chat or a post.
// Whatever draws the preview reads only the page's head, so each number gets a page that is nothing but a head and sends people on to the real one.
// Runs at the end of `pnpm build`. The pictures are made beforehand by devtools/door-pictures.mjs.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SITE = 'https://quorumchamber.com';
export const DOORS = [
  { page: 'predictable', count: 101, asks: 'beat', title: (n) => `${n}% predictable. And you?`, about: 'That’s how much of one sentence an open AI saw coming. Write one it can’t.', alt: (n) => `${n}% predictable. A page of a hundred words drawn as bars, with ${n} of them in color.` },
  { page: 'which', count: 1024, asks: 'friend', title: (n) => `I’m seat ${n.toLocaleString('en-US')}. Which one are you?`, about: 'Write one line about yourself. An open AI made of 1,024 small experts reads it live and shows you the one your line calls.', alt: (n) => `A ring of 1,024 dots, one for each expert of an open AI, with a line to number ${n.toLocaleString('en-US')}.` },
  { page: 'sit', count: 1024, asks: 'by', title: (n) => `I sat in seat ${n.toLocaleString('en-US')} of an AI. Sit next to me?`, about: 'It’s reading A Christmas Carol out loud. Press one button and your browser works on the words. No wallet, nothing to install.', alt: (n) => `The 1,024 seats of an open AI as dots, with seat ${n.toLocaleString('en-US')} lit up.` },
];

export function door({ page, asks, title, about, alt }, n) {
  const to = `/${page}/?${asks}=${n}`, picture = `${SITE}/doors/${page}/${n}.webp`;
  const meta = [['property', 'og:type', 'website'], ['property', 'og:site_name', 'Quorum'], ['property', 'og:url', `${SITE}/${page}/${n}/`], ['property', 'og:title', title(n)], ['property', 'og:description', about], ['property', 'og:image', picture], ['property', 'og:image:type', 'image/webp'], ['property', 'og:image:width', 1200], ['property', 'og:image:height', 630], ['property', 'og:image:alt', alt(n)],
    ['name', 'twitter:card', 'summary_large_image'], ['name', 'twitter:title', title(n)], ['name', 'twitter:description', about], ['name', 'twitter:image', picture], ['name', 'twitter:image:alt', alt(n)], ['name', 'description', about], ['name', 'robots', 'noindex'], ['name', 'viewport', 'width=device-width, initial-scale=1']];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title(n)}</title>${meta.map(([k, a, v]) => `<meta ${k}="${a}" content="${v}">`).join('')}<script>location.replace(${JSON.stringify(to)})</script><style>body{background:#05080e;font:18px system-ui;padding:3rem}a{color:#edf1f7}</style></head><body><a href="${to}">${title(n)}</a></body></html>`;
}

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
  console.log(`${made} doors`);
}
