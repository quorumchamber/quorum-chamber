import { FLOOR } from './floor';

/** look, look-phone: the claim box came into view. short: the wallet holds less than one seat's worth. no: declined in the wallet. open: the tab answers. */
export type Step = 'look' | 'look-phone' | 'send' | 'wallet' | 'short' | 'sign' | 'no' | 'fail' | 'claimed' | 'open';

const sent = new Set<Step>();

/** Counts how far people get on the way to a seat. The step's name is all that is sent: no wallet, no amount, nothing that tells two visitors apart. */
export function step(name: Step) {
  if (sent.has(name) || navigator.webdriver || !/(^|\.)quorumchamber\.com$/.test(window.location.hostname)) return;
  sent.add(name);
  void fetch(`${FLOOR}/v1/step/${name}`, { mode: 'no-cors', keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer' }).catch(() => {});
}
