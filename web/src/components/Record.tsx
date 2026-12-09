'use client';

import { useMemo, useState } from 'react';
import { b58decode, b58encode, fromHex, hex } from '@/lib/b58';
import { R, short, usdc } from '@/lib/rehearsal';
import { Decode } from './Decode';
import { Roll } from './Roll';
import s from './Record.module.css';
import { Words } from './Words';

const T = R.sampleTally;
const SCALE = 1_000_000;

function median(xs: number[]) {
  const a = [...xs].sort((x, y) => x - y);
  return a[Math.floor(a.length / 2)];
}

type Verdict = { ok: boolean; text: string } | null;

function Tally() {
  const original = useMemo(() => fromHex(T.message), []);
  const [bump, setBump] = useState(false);
  const [verdict, setVerdict] = useState<Verdict>(null);
  const msg = useMemo(() => {
    const m = original.slice();
    if (bump) {
      const v = new DataView(m.buffer);
      v.setBigUint64(80, v.getBigUint64(80, true) + 1n, true);
    }
    return m;
  }, [original, bump]);
  const view = new DataView(msg.buffer);
  const total = view.getBigUint64(80, true);
  const fields = [
    { name: 'domain', bytes: msg.subarray(0, 16), shown: new TextDecoder().decode(msg.subarray(0, 16)), cls: s.f0 },
    { name: 'tab', bytes: msg.subarray(16, 48), shown: short(b58encode(msg.subarray(16, 48)), 8), cls: s.f1 },
    { name: 'node', bytes: msg.subarray(48, 80), shown: `${short(b58encode(msg.subarray(48, 80)), 8)} (${T.node})`, cls: s.f2 },
    { name: 'total owed', bytes: msg.subarray(80, 88), shown: `${total.toString()} units`, cls: s.f3 },
    { name: 'usage hash', bytes: msg.subarray(88, 120), shown: short(hex(msg.subarray(88, 120)), 10), cls: s.f4 },
  ];

  const verify = async () => {
    try {
      const key = await crypto.subtle.importKey('raw', b58decode(T.sessionKey), { name: 'Ed25519' }, false, ['verify']);
      const ok = await crypto.subtle.verify({ name: 'Ed25519' }, key, b58decode(T.signature), msg);
      setVerdict(ok
        ? { ok, text: `Valid. Session key ${short(T.sessionKey, 6)} signed exactly these 120 bytes, so ${T.node} can redeem ${total.toString()} units from this tab and nothing more.` }
        : { ok, text: 'Rejected. One unit more and the signature no longer matches; the program refuses the redeem before any money moves.' });
    } catch {
      setVerdict({ ok: false, text: 'This browser has no Ed25519 in WebCrypto. Recent Chrome, Safari and Firefox do; the program checks it on chain either way.' });
    }
  };

  return (
    <div className={s.tally}>
      <div className={s.tallyHead}>
        <h3>A real tally, checked in your browser</h3>
        <p>This is the last tally the user&rsquo;s session key signed for {T.node} in the rehearsal: 120 bytes, the only thing a seat needs to get paid.</p>
      </div>
      <p className={s.bytes} aria-label="Tally bytes in hex">
        {fields.map((f) => <span key={f.name} className={f.cls}>{hex(f.bytes)}</span>)}
      </p>
      <dl className={s.fields}>
        {fields.map((f) => (
          <div key={f.name}>
            <dt><i className={f.cls} />{f.name} <span className="mono">({f.bytes.length} B)</span></dt>
            <dd className="mono"><Decode live text={f.shown} /></dd>
          </div>
        ))}
      </dl>
      <div className={s.actions}>
        <button className="btn btn-primary" onClick={verify}>Verify the signature</button>
        <label className={s.bump}>
          <input type="checkbox" checked={bump} onChange={(e) => { setBump(e.target.checked); setVerdict(null); }} />
          Add one unit to the total
        </label>
      </div>
      {verdict && <p className={verdict.ok ? s.ok : s.no} role="status">{verdict.text}</p>}
      <p className="note">Signature {short(T.signature, 10)}. Redeemed on the local validator in transaction {T.redeemSignature ? short(T.redeemSignature, 10) : 'n/a'}.</p>
    </div>
  );
}

export function Record() {
  const ms = R.runs.flatMap((r) => r.steps.map((x) => x.ms));
  const totalPaid = BigInt(R.tab.paid);
  const date = new Date(R.generatedAt).toISOString().slice(0, 10);
  return (
    <section id="record" className={`section ${s.record}`}>
      <div className="wrap">
        <p className="kicker">The record</p>
        <div className={s.top}>
          <h2 className="display"><Words>Rehearsed end to end.</Words><br /><span className="lit"><Words>Every number below came out of it.</Words></span></h2>
          <div>
            <p className="lede">
              The real program on a local Solana validator, real token accounts, six seat servers, one user with one tab. The model is the toy you just ran in the chamber above. Prices were scaled up {SCALE.toLocaleString('en-US')}× so the amounts are readable, and a {R.latencyMs} ms network delay was injected on every call.
            </p>
            <p className="note">Run {date} · program {short(R.programId, 6)} · weights root {short(R.model.weightsRoot, 10)}</p>
          </div>
        </div>

        <div className={`panel ${s.block}`}>
          <h3>Three prompts, split across the seats and on one machine</h3>
          <div className="table-scroll">
            <table className="table" data-rows="">
              <thead><tr><th>Prompt</th><th>One machine</th><th>The chamber</th><th>Match</th><th className="r">Rewinds</th><th className="r">Tokens</th></tr></thead>
              <tbody>
                {R.runs.map((r) => (
                  <tr key={r.prompt}>
                    <td className="mono">{r.prompt}</td>
                    <td className="mono"><Decode text={r.fingerprintLocal} /></td>
                    <td className="mono"><Decode text={r.fingerprintSwarm} delay={120} /></td>
                    <td className={r.identical ? s.yes : s.nope}>{r.identical ? 'bit for bit' : 'different'}</td>
                    <td className="r mono num"><Roll value={r.rewinds} /></td>
                    <td className="r mono num"><Roll value={r.steps.length} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="note">Median {Math.round(median(ms))} ms a token through 5 expert layers at {R.latencyMs} ms injected delay (toy model; GLM-5.2 timings are published from live seats).</p>
        </div>

        <div className={`panel ${s.block}`}>
          <h3>Six holders, paid by the program</h3>
          <div className="table-scroll">
            <table className="table" data-rows="">
              <thead><tr><th>Holder</th><th>Seat</th><th className="r">Holds</th><th className="r">Seats</th><th className="r">Calls</th><th className="r">Redeemed (USDC, scaled)</th><th>What happened</th></tr></thead>
              <tbody>
                {R.nodes.map((n) => {
                  const refused = R.redeems.find((x) => x.label === n.label && !x.ok && x.error);
                  return (
                    <tr key={n.label}>
                      <td>{n.label}</td>
                      <td>{n.role}</td>
                      <td className="r mono num"><Roll value={`${n.holdPct}%`} /></td>
                      <td className="r mono num"><Roll value={n.seats.length} /></td>
                      <td className="r mono num"><Roll value={n.calls} /></td>
                      <td className="r mono num"><Roll value={usdc(n.redeemed)} /></td>
                      <td className={n.dropped ? s.nope : ''}>
                        {n.dropped ? `Caught on its first checked answer (seat ${n.dropped.match(/seat (\d+)/)?.[1]}). Never paid.`
                          : refused ? `Sold its tokens: redeem refused with ${refused.error}. Bought back, then paid.`
                          : n.front ? `Front bench, ${n.front} of the 4 busiest seats.` : 'Back bench.'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className={s.pair}>
          <div className={`panel ${s.ledger}`}>
            <h3>The tab balances to the unit</h3>
            <dl data-kids="">
              <div><dt>Deposited</dt><dd className="mono num"><Roll value={usdc(R.tab.deposit)} /></dd></div>
              <div><dt>Redeemed by four seats, plus Tamsin after buying back</dt><dd className="mono num"><Roll value={usdc(totalPaid)} delay={150} /></dd></div>
              <div><dt>Back to the user at close</dt><dd className="mono num"><Roll value={usdc(R.tab.left)} delay={300} /></dd></div>
              <div className={s.sum}><dt>Deposited minus both</dt><dd className="mono num"><Roll value={usdc(BigInt(R.tab.deposit) - totalPaid - BigInt(R.tab.left))} delay={650} /></dd></div>
            </dl>
            <p className="note">The user held {R.user.holdPct}% of supply and paid the {R.user.rateBp / 100}% holder rate. The program took nothing; it has no fee to take.</p>
          </div>
          <Tally />
        </div>
      </div>
    </section>
  );
}
