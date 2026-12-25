/** Somebody's result as a link: /predictable/58/, /which/926/, /sit/402/ or /600/17/. It opens the page with their number on it, and its preview shows that number. Written after the build by devtools/doors.mjs. */
export const doorTo = (page: 'predictable' | 'which' | 'sit' | '600', n: number) => `https://quorumchamber.com/${page}/${n}/`;
