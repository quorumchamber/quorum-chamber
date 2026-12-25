/** Somebody's result as a link: /predictable/58/, /which/926/ or /sit/402/. It opens the page with their number on it, and its preview shows that number. Written after the build by devtools/doors.mjs. */
export const doorTo = (page: 'predictable' | 'which' | 'sit', n: number) => `https://quorumchamber.com/${page}/${n}/`;
