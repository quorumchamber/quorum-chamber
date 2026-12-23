// The one function in a seat's work that machines disagree on. Node's Math.exp is fdlibm's, but on ARM the compiler fuses
// its multiplies and adds, and about one value in two thousand comes out a last bit away from what x86 gives; browsers each
// have their own. A seat's answer is checked to the last bit against another machine's, so the steps are written out here
// and every machine takes the same ones. On x86 this is Math.exp, bit for bit (devtools/exp-check.ts).
const D = new Float64Array(1), W = new Uint32Array(D.buffer);
const pow2 = (k: number) => { W[0] = 0; W[1] = (0x3ff + k) << 20; return D[0]; };

/** e^x, step for step as fdlibm does it. */
export function exp(x: number): number {
  if (!(Math.abs(x) < 700)) return Math.exp(x);
  const size = Math.abs(x);
  let k = 0, hi = 0, lo = 0;
  // ln2/2 and 3·ln2/2, as fdlibm has them: it compares the top 32 bits only.
  if (size >= 0.3465735912322998) {
    if (x === 1) return Math.E;
    k = size < 1.0397205352783203 ? Math.sign(x) : Math.trunc(1.44269504088896338700 * x + (x < 0 ? -0.5 : 0.5));
    hi = x - k * 6.93147180369123816490e-1;
    lo = k * 1.90821492927058770002e-10;
    x = hi - lo;
  } else if (size < 3.725290298461914e-9) return 1 + x;
  const t = x * x;
  const c = x - t * (1.66666666666666019037e-1 + t * (-2.77777777770155933842e-3 + t * (6.61375632143793436117e-5 + t * (-1.65339022054652515390e-6 + t * 4.13813679705723846039e-8))));
  if (k === 0) return 1 - ((x * c) / (c - 2) - x);
  return (1 - (lo - (x * c) / (2 - c) - hi)) * pow2(k);
}

export const silu = (v: number) => v / (1 + exp(-v));
