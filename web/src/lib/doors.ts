/** Somebody's result as a link: /predictable/58/, /which/926/, /sit/402/, /600/17/ or /fast/13/. It opens the page with their number on it, and its preview shows that number. Written after the build by devtools/doors.mjs. */
export const doorTo = (page: 'predictable' | 'which' | 'sit' | '600' | 'fast', n: number) => `https://quorumchamber.com/${page}/${n}/`;
