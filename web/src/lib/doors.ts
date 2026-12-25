/** Somebody's result as a link: /predictable/58/ or /which/926/. It opens the page with their number on it, and its preview shows that number. Written after the build by devtools/doors.mjs. */
export const doorTo = (page: 'predictable' | 'which', n: number) => `https://quorumchamber.com/${page}/${n}/`;
