// What a GLM model keeps about a conversation while it writes, the KV cache. From the config its authors published: every token leaves
// 512 + 64 numbers in each of the 78 layers and 128 more in the 21 that keep an index, two bytes a number. GLM-5.4 walks 28 of its
// layers twice, but the second time it looks back only 128 tokens, a few megabytes for the longest chat, so the sum holds for both.
export const TOKEN_BYTES = (78 * (512 + 64) + 21 * 128) * 2;
/** The longest conversation either of them reads. */
export const LONGEST = 1_048_576;
const SHORTEST = 1_000;

/** Tokens at one place of the slider, 0 to 100: every step makes the chat longer by the same share. */
export const tokensAt = (at: number) => Math.round(SHORTEST * (LONGEST / SHORTEST) ** (Math.min(100, Math.max(0, at)) / 100));
export const gbOf = (tokens: number) => (tokens * TOKEN_BYTES) / 1e9;
/** "95 MB", "2.4 GB", "100 GB". */
export const sizeOf = (gb: number) => (gb < 1 ? `${Math.round(gb * 1000)} MB` : `${gb < 10 ? gb.toFixed(1) : Math.round(gb)} GB`);
/** Three words for every four tokens, to two figures. */
export const wordsOf = (tokens: number) => { const n = tokens * 0.75, r = 10 ** (Math.floor(Math.log10(n)) - 1); return Math.round(n / r) * r; };

/** Tokens it goes back to for each new one, picked by a small index in 21 of its layers: `index_topk` in the config of both models. */
export const LOOKS = 2_048;
/** The share of a chat that is, "1.6%", or null while it still looks at all of it. */
export const lookOf = (tokens: number) => { if (tokens <= LOOKS) return null; const p = (LOOKS / tokens) * 100; return `${p < 10 ? p.toFixed(1) : Math.round(p)}%`; };

const LIKE: [number, string][] = [[3_000, 'A question and its answer'], [14_000, 'A long article'], [60_000, 'A thick report'], [220_000, 'A novel'], [LONGEST, 'A shelf of novels']];
export const likeOf = (tokens: number) => (tokens >= LONGEST ? 'All it can read at once' : LIKE.find(([most]) => tokens < most)![1]);
