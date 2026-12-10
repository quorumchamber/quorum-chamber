'use client';

import { useEffect, useState } from 'react';
import { getStatus, type Status } from '@/lib/floor';
import { Roll } from './Roll';
import s from './SeatLive.module.css';

const usd = (micro: string | bigint) => `$${(Number(micro) / 1e6).toFixed(4)}`;
const short = (name: string) => (name.startsWith('OLMoE-1B-7B') ? 'OLMoE 7B' : name);

export function SeatLive() {
  const [st, setSt] = useState<Status | null>(null);
  const [down, setDown] = useState(false);

  useEffect(() => {
    let alive = true;
    const pull = () =>
      getStatus(AbortSignal.timeout(8000))
        .then((v) => { if (alive) { setSt(v); setDown(false); } })
        .catch(() => alive && setDown(true));
    pull();
    const t = setInterval(pull, 10_000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const ms = st?.machines ?? [];
  const calls = ms.reduce((a, m) => a + BigInt(m.calls), 0n);
  const paid = ms.reduce((a, m) => a + BigInt(m.paidMicro), 0n);
  const seats = ms.reduce((a, m) => a + m.seats, 0);
  const ready = st?.phase === 'ready' && !down;
  const rows = ms.length ? ms : Array.from({ length: 6 }, () => null);

  return (
    <div className={`panel ${s.live}`}>
      <div className={s.head}>
        <span className={`${s.dot} ${ready ? '' : s.off}`} aria-hidden="true" />
        <h3>Seats being paid right now</h3>
        <span className={s.meta}>{st ? `${short(st.model.name)} · ${st.model.seats.toLocaleString('en-US')} seats · ${ms.length} machines` : down ? 'Floor unreachable' : 'Reading the floor'}</span>
      </div>
      <div className="table-scroll">
        <table className={`table ${s.table}`}>
          <thead>
            <tr><th>Machine</th><th className="r">Seats</th><th className="r">Calls answered</th><th className="r">Vouchers signed to it</th><th className="r">Average reply</th><th>Status</th></tr>
          </thead>
          <tbody>
            {rows.map((m, i) => (
              <tr key={m?.node ?? i}>
                <td className="nw"><span className={s.swatch} style={{ ['--i' as string]: i }} />{m?.label ?? `seat-${i + 1}`}<span className={s.node}>{m ? `${m.node.slice(0, 4)}…${m.node.slice(-4)}` : ''}</span></td>
                <td className="r mono">{m ? m.seats : '·'}</td>
                <td className="r mono"><Roll live value={m ? Number(m.calls).toLocaleString('en-US') : '0'} /></td>
                <td className="r mono"><Roll live value={m ? usd(m.paidMicro) : '$0.0000'} /></td>
                <td className="r mono">{m?.avgMs != null ? `${m.avgMs.toFixed(1)} ms` : '·'}</td>
                <td className={m?.bad ? s.bad : s.ok}>{m ? (m.bad ? 'caught, dropped' : 'seated') : ''}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>All machines</td>
              <td className="r mono">{seats ? seats.toLocaleString('en-US') : '·'}</td>
              <td className="r mono"><Roll live value={calls.toLocaleString('en-US')} /></td>
              <td className="r mono"><Roll live value={usd(paid)} /></td>
              <td />
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="note">Live from the floor, every 10 seconds. These six machines are run by the team on the public chamber. The demo tab pays $1 per million expert calls: each voucher is signed by the asker&rsquo;s session key and checked by the machine, and nothing settles on chain yet.</p>
    </div>
  );
}
