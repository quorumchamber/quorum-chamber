// Is src/model/exp.ts this machine's Math.exp, bit for bit? On x86 it has to be; on ARM Node's own differs now and then.
//   node devtools/exp-check.ts [millions of values, 8]
import { exp } from '../src/model/exp.ts';

const n = Number(process.argv[2] ?? 8) * 1e6;
let differ = 0, first = 0;
const see = (x: number) => { if (!Object.is(exp(x), Math.exp(x)) && !differ++) first = x; };
for (let i = 0; i < n; i++) see((Math.random() - 0.5) * [4, 40, 1390, 10 ** (-12 * Math.random())][i % 4]);
for (const edge of [0.3465735912322998, 0.34657359027997264, 1.0397205352783203, 1.0397207708399179, 3.725290298461914e-9, 0, 1, 700]) for (let j = -2000; j <= 2000; j++) for (const sign of [1, -1]) see(sign * edge * (1 + j * 2 ** -52));
console.log(`${process.arch} ${process.version}: ${differ} of ${n.toLocaleString('en-US')} differ${differ ? `, first ${first}` : ''}`);
