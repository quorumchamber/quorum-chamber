import { FLOOR } from './floor';

/** six: the page of the 600 experts was opened. expert: somebody took one of them. solved: their browser answered with the same bytes. signed: they left initials. going: they told their browser to go on by itself. passed: they came by the link of somebody who had run one. home, live, seat, run, runnew, models, which, together, predictable, agents, sit: a page was opened, run and runnew for GLM-5.2 and GLM-5.4. pick: somebody chose their computer's memory. ask: a first question went to the live demo. found: it told somebody their seat. friend: that page was opened from a friend's link. lent: a holder copied a link for a friend. borrowed: the live page was opened from one. chair: somebody took a seat without a wallet. sat: their browser's first answer was right. beside: they came by a friend's link. bring: somebody who sits there copied or sent that link. joined: whoever they sent it to sat down. command: somebody copied the line that runs a GLM model at home. timed: somebody timed their computer on one word's calls. homesit, homeask: they pressed a seat, or sent a question, on the front page. invited: the group page was opened from a link with computers in it. added: somebody added one there. passed: they copied the link. post: somebody went to X with what their computer holds. look, look-phone: the claim box came into view. short: the wallet holds less than one seat's worth. no: declined in the wallet. open: the tab answers. */
export type Page = 'home' | 'live' | 'seat' | 'run' | 'runnew' | 'models' | 'which' | 'together' | 'predictable' | 'agents' | 'sit' | 'cent' | 'word' | 'again' | 'six';
export type Step = `${Page}${'' | '-phone'}` | 'ask' | 'expert' | 'solved' | 'signed' | 'going' | 'passed' | 'own' | 'owned' | 'command' | 'timed' | 'homesit' | 'homeask' | 'again-run' | 'again-same' | 'again-copy' | 'linked' | 'app' | 'lent' | 'borrowed' | 'chair' | 'sat' | 'beside' | 'bring' | 'joined' | 'found' | 'foreseen' | 'beat' | 'friend' | 'invited' | 'added' | 'passed' | 'pick' | 'post' | 'look' | 'look-phone' | 'send' | 'wallet' | 'short' | 'sign' | 'no' | 'fail' | 'claimed' | 'open' | 'sealed' | 'opened';

const sent = new Set<Step>();

/** Counts how far people get, from the first page to a seat. The step's name is all that is sent: no wallet, no amount, nothing that tells two visitors apart. */
export function step(name: Step) {
  if (sent.has(name) || navigator.webdriver || !/(^|\.)quorumchamber\.com$/.test(window.location.hostname)) return;
  sent.add(name);
  void fetch(`${FLOOR}/v1/step/${name}`, { mode: 'no-cors', keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer' }).catch(() => {});
}
