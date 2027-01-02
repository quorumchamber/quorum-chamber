/** Every page a visitor can open; the sitemap is made of it. A new page goes here too: node/test/web-pages.test.ts looks. */
export const PAGES = ['', 'fast/', 'cheat/', 'tale/', 'race/', 'system-prompt/', 'table/', 'sort/', 'typos/', '600/', 'run-glm-5-4/', 'run-glm-5-2/', 'run-ling-3-3-flash/', 'glm-4-7-flash/', 'live/', 'page/', 'seat/', 'sit/', 'room/', 'which/', 'predictable/', 'together/', 'agents/', 'settle/', 'word/', 'again/', 'models/', 'atlas/', 'docs/', 'poem/', 'shipped/', 'record/', 'repo/', 'onchain/', 'side-by-side/', 'embed/'];

/** What people may call a page that has another name. */
export const CALLED: Record<string, string> = {
  check: 'word', verify: 'word', fold: 'word', root: 'word', merkle: 'word', lie: 'cheat', story: 'tale', stories: 'tale', tales: 'tale', storyteller: 'tale', fairy: 'tale', 'fairy-tale': 'tale', referee: 'cheat', judge: 'cheat', caught: 'cheat', dispute: 'cheat', glm: 'run-glm-5-2', 'glm-5': 'run-glm-5-2', 'glm-5-2': 'run-glm-5-2', 'run-glm': 'run-glm-5-2', 'run-glm-5': 'run-glm-5-2', 'glm-4-7': 'glm-4-7-flash', 'glm-flash': 'glm-4-7-flash', 'ask-glm': 'glm-4-7-flash', 'glm-5-4': 'run-glm-5-4', ling: 'run-ling-3-3-flash', 'run-ling': 'run-ling-3-3-flash', 'ling-3-3-flash': 'run-ling-3-3-flash',
  addresses: 'onchain', address: 'onchain', wallets: 'onchain', contract: 'onchain', program: 'onchain', proof: 'onchain',
  widget: 'embed', embeds: 'embed', 'ask-box': 'embed', script: 'embed', vs: 'side-by-side', compare: 'side-by-side', 'two-models': 'side-by-side',
  cent: 'settle', pay: 'settle', paid: 'settle', x402: 'settle', till: 'settle', settled: 'settle', buy: 'settle',
  seats: 'seat', claim: 'seat', hold: 'seat', holders: 'seat', chair: 'sit', join: 'sit', 'take-a-seat': 'sit', demo: 'live', chat: 'live', app: 'live', try: 'live', ram: 'together', memory: 'together', laptops: 'together', friends: 'together',
  map: 'atlas', experts: 'atlas', faces: 'atlas', bot: 'agents', prompt: 'system-prompt', prompts: 'system-prompt', tables: 'table', csv: 'table', spelling: 'typos', replies: 'sort', words: 'word', laps: 'table', code: 'repo', codebase: 'repo', github: 'repo', tokens: 'repo', tokenizer: 'repo', context: 'repo',
};

/**
 * The page somebody meant who typed an address off a picture and got it a little wrong: run-glm-5.2, Live, typo, poems.
 * Nothing when two pages are as close, or none is. This function is also written into the page as it stands, to run before anything
 * is drawn, so it must not reach for anything outside itself.
 */
export function meant(typed: string, pages: string[], called: Record<string, string>): string | null {
  let said = typed; try { said = decodeURIComponent(typed); } catch { /* as it came */ }
  const flat = (t: string) => t.toLowerCase().replace(/\.html?$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''), bare = (t: string) => t.replace(/-/g, '');
  const parts = said.split('/').map(flat).filter(Boolean), at = parts[0]; if (!at) return null;
  const names = pages.map((p) => p.replace(/\/$/, '')).filter(Boolean);
  const same = names.find((n) => bare(n) === bare(at)); if (same) return `/${same}/`;
  const other = Object.keys(called).find((n) => bare(n) === bare(at)); if (other) return `/${called[other]}/`;
  // Letters put in, left out, changed, or two of them swapped.
  const far = (a: string, b: string) => {
    const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i ? (j ? 0 : i) : j)));
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
    return d[a.length][b.length];
  };
  const word = bare(at), most = word.length < 3 ? 0 : word.length < 7 ? 1 : 2;
  const near = names.map((n) => ({ n, d: far(word, bare(n)) })).filter((x) => x.d <= most).sort((a, b) => a.d - b.d);
  return near.length && (near.length === 1 || near[0].d < near[1].d) ? `/${near[0].n}/` : null;
}
