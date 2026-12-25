'use client';

import Link from 'next/link';
import { useEffect, useState, type CSSProperties } from 'react';
import { best, command, FILES, FIRST_BUILD, fromDisk, needs, OFF_THE_DISK_SECS, SPEEDS, TALK_GB } from '@/lib/athome';
import type { RunModel } from '@/lib/fits';
import { step } from '@/lib/step';
import { CopyLine } from './CopyLine';
import s from './AtHome.module.css';

/** The right end of the bars: the most memory that can be picked, and a little. */
const ACROSS = 530;
const at = (gb: number) => `${(gb / ACROSS) * 100}%`;

/** The files people run one of the GLM models from, which of them fit in the memory somebody picked, the command, and how fast it went for others. */
export function AtHome({ model, memory }: { model: RunModel; memory: number }) {
  const { name } = model, { by, repo, files } = FILES[name], fit = best(name, memory), disk = fromDisk(memory);
  const [picked, pick] = useState<string | null>(null);
  useEffect(() => pick(null), [memory, name]);
  const file = files.find((f) => f.quant === picked) ?? fit ?? files[0], fits = needs(file) <= memory;
  return (
    <section className={`panel ${s.box}`} aria-labelledby="athome">
      <h2 id="athome">Run it at home</h2>
      <p className={s.says}>
        {fits
          ? <>{file === fit ? 'Take' : 'Or take'} <b>{file.quant}</b>. It’s {file.gb} GB, and with about {TALK_GB} GB for your conversation it fits in your {memory} GB.</>
          : fit
            ? <><b>{file.quant}</b> is {file.gb} GB. That’s more than your {memory} GB can hold with a conversation next to it. {fit.quant} fits.</>
            : <>{by}’s smallest file is {files[0].gb} GB, so your {memory} GB can’t hold it. {disk
                ? <>The rest can come off a fast SSD while it writes: on {disk.on}, <a className="link" href={disk.url} target="_blank" rel="noopener noreferrer">{disk.who}</a> got {disk.rate} tokens a second from GLM-5.4 that way, with a smaller file and a program they changed for it.</>
                : <>Reading it off the disk instead took somebody with 16 GB {OFF_THE_DISK_SECS} seconds for every token of GLM-5.1.</>}</>}
      </p>
      <fieldset className={s.files} style={{ '--mine': at(memory) } as CSSProperties}>
        <legend>{by}’s files for llama.cpp{files[0].same ? <span className={s.narrow}>, and how often each picks the word the original would</span> : null}</legend>
        <div className={s.head} aria-hidden="true"><span>File</span><span /><span>Size</span>{files[0].same && <span>Same word as the original</span>}</div>
        {files.map((f) => (
          <label key={f.quant} className={needs(f) <= memory ? s.fits : undefined}>
            <input type="radio" name="file" value={f.quant} checked={f === file} onChange={() => pick(f.quant)} />
            <span className={s.name}>{f.quant}</span>
            <span className={s.bar}><i style={{ width: at(f.gb) }} /><u aria-hidden="true" /></span>
            <span className={`num ${s.gb}`}>{f.gb.toFixed(1)} GB</span>
            {f.same && <span className={`num ${s.same}`}>{(f.same * 100).toFixed(1)}%</span>}
          </label>
        ))}
        <div className={s.end} aria-hidden="true"><span className={s.bar}><b className={memory > ACROSS / 2 ? s.left : undefined}>Your {memory} GB</b></span></div>
      </fieldset>
      <CopyLine text={command(name, file)} label="Copy the command" onCopy={() => step('command')} />
      <p className={s.how}>
        {name === 'GLM-5.4' ? <>You need llama.cpp {FIRST_BUILD} or newer: GLM-5.4 went in on December 24. </> : null}
        The first run downloads the whole file. Count main memory and graphics memory together, because what doesn’t fit on your graphics card goes to main memory. More about these files on <a className="link" href={`https://huggingface.co/${repo}`} target="_blank" rel="noopener noreferrer">their page</a>.
      </p>
      <h3>How fast it went for others</h3>
      <div className={s.scroll}>
        <table>
          <thead><tr><th scope="col">Computer</th><th scope="col">What it ran</th><th scope="col" className={s.right}>Tokens a second</th><th scope="col">Measured by</th></tr></thead>
          <tbody>
            {SPEEDS.map((x) => (
              <tr key={x.machine}><td>{x.machine}</td><td>{x.ran}</td><td className={`num ${s.right}`}>{x.rate % 1 ? x.rate : x.rate.toFixed(1)}</td><td><a className="link" href={x.url} target="_blank" rel="noopener noreferrer">{x.who}</a></td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="note">We didn’t measure these, the people linked did. The smaller the file, the worse it writes: Shardio Labs give theirs a perplexity of 4.9 on a text where 8 bits get 2.0, and lower is better. GLM-5.4 makes 824 calls to its experts for a word where GLM-5.2 makes 600, so expect less from it on the same computer. Files and speeds as of December 25, 2026.</p>
      <p className={s.or}>{fit ? 'Rather hold a piece than all of it?' : 'Nothing here fits?'} <Link href="/sit/" className="link">Sit in one seat of a smaller open model</Link>, 13 MB, no wallet. Seats of {name} are what we’re building next to it.</p>
    </section>
  );
}
