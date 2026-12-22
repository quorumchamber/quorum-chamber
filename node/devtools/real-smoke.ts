// The whole real-chamber path on this machine with seeded random weights: three seat servers, the floor server,
// one chat over HTTP. No model is downloaded; the numbers are noise, the plumbing is real.
import { randomChamber } from '../test/random-moe.ts';

const { url } = await randomChamber();
const st = await (await fetch(`${url}/v1/status`)).json();
console.log('status', st.phase, st.machines.length, 'machines', 'proof', st.proof.map((p: { fingerprint: string }) => p.fingerprint.slice(0, 10)));
const res = await fetch(`${url}/v1/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'hello chamber', maxTokens: 12, seed: 'smoke' }) });
const text = await res.text();
const events = text.split('\n\n').filter(Boolean).map((b) => b.split('\n')[0].slice(7));
console.log('events', events.join(' '));
const done = text.split('\n\n').find((b) => b.startsWith('event: done'));
console.log('done', done?.slice(0, 400));
const rp = await (await fetch(`${url}/v1/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ proof: 'quorum-proof-2' }) })).text();
const blocks = rp.split('\n\n').filter(Boolean);
console.log('replay vouchers', blocks.filter((b) => b.startsWith('event: voucher')).length, 'tokens', blocks.filter((b) => b.startsWith('event: token')).length);
console.log('replay proof', JSON.stringify(JSON.parse(blocks.find((b) => b.startsWith('event: done'))!.split('data: ')[1]).proof));
const v1 = blocks.find((b) => b.startsWith('event: voucher'));
console.log('voucher', v1?.slice(0, 260));
const st2 = await (await fetch(`${url}/v1/status`)).json();
console.log('audit', st2.audit.checked, st2.audit.identical, 'machines', st2.machines.map((m: { label: string; calls: string; paidMicro: string }) => `${m.label}:${m.calls}/${m.paidMicro}`).join(' '));
process.exit(0);
