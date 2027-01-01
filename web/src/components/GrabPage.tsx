'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { brand } from '@/lib/brand';
import { button, carrying } from '@/lib/grab';
import { step } from '@/lib/step';
import { Footer } from './Footer';
import { Nav } from './Nav';
import { Words } from './Words';
import s from './GrabPage.module.css';

const TITLE = 'How 744 billion parameters write with most of themselves asleep';

export function GrabPage() {
  const drag = useRef<HTMLAnchorElement>(null), story = useRef<HTMLElement>(null), quiet = useRef(false), [mac, setMac] = useState(false), [told, setTold] = useState(false);
  useEffect(() => {
    quiet.current = new URLSearchParams(window.location.search).has('test');
    if (!quiet.current) step(matchMedia('(pointer: coarse)').matches ? 'grab-phone' : 'grab');
    setMac(/Mac/.test(navigator.platform));
    // React doesn't write such an address itself.
    drag.current?.setAttribute('href', button(location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? location.origin : brand.site));
  }, []);
  const tryIt = () => {
    if (!quiet.current) step('grabtry');
    const to = `/live/?page${quiet.current ? '&test' : ''}`, name = carrying(TITLE, location.hostname, story.current?.innerText ?? '');
    if (!window.open(to, name)) { window.name = name; window.location.href = to; }
  };
  return (
    <>
      <Nav solid />
      <main className={s.page}>
        <div className="wrap">
          <header className={s.head}>
            <h1 className="display" data-r=""><span><Words>Ask the page</Words></span> <span className="lit"><Words>you’re on.</Words></span></h1>
            <p className="lede">Drag the button to your bookmarks bar, once. After that, press it on any web page and an open model has the page in front of it when you ask.</p>
          </header>

          <section className={s.bar} aria-label="The button">
            <div className={s.tab}>
              {/* The real thing: dragged up, it is the bookmark. */}
              <a ref={drag} className={s.grab} draggable onClick={(e) => { e.preventDefault(); setTold(true); }}><i aria-hidden="true" />Ask this page</a>
              <p role="status">{told ? 'Here it does nothing. Drag it up to the bar, then press it on another page.' : `Drag it up to the bookmarks bar. No bar? Press ${mac ? '⌘ Shift B' : 'Ctrl Shift B'}.`}</p>
            </div>
            <p className={s.phone}>Phones have no bookmarks bar, so this one is for a computer. On a phone, copy the text and <Link href="/live/">paste it here</Link>, or try it on the article below.</p>
          </section>

          <section className={s.try}>
            <div className={s.side}>
              <h2>Or try it on this one first</h2>
              <p>It opens the live chamber with these words in it, the way the button does. Then ask how many experts a word takes, or have it all in three sentences.</p>
              <button type="button" className="btn btn-primary" onClick={tryIt}>Ask this article</button>
            </div>
            <article ref={story} className={s.story}>
              <h3>{TITLE}</h3>
              <p>GLM-5.2 is an open model. Its makers put all 744 billion of its parameters on Hugging Face under the MIT licence, and anybody may download them. The files take 1.5 terabytes. Packed to four bits a number they still take 404 gigabytes, more memory than almost any computer at home has.</p>
              <p>The model doesn’t use all of that at once. It has 78 layers, and in 75 of them the work is split between 256 experts. For every word, a small part of the layer picks eight of the 256 and leaves the others asleep. That makes 600 experts called for a word, out of 19,200.</p>
              <p>One expert packed to four bits is 20 megabytes. The 600 of one word come to 12 gigabytes. What goes to an expert and comes back is far smaller: about 25 kilobytes a call, and less than 15 megabytes for the whole word. That is 817 times less than the experts themselves.</p>
              <p>So it is cheaper to send the question to the expert than the expert to the question, and that is what Quorum is built on. Each expert stays in the memory of one computer, and only numbers travel. A laptop with 16 gigabytes can hold about 800 experts, so 24 laptops could hold them all.</p>
              <p>The price is the journey. A layer can’t start before the one under it is done, so a word goes out and back 75 times. At 20 milliseconds a trip, that is a second and a half for every word. When the next few words are easy to guess, several of them can share a trip, and that is how it gets shorter.</p>
            </article>
          </section>

          <dl className={s.asked}>
            <div><dt>What does it take from a page?</dt><dd>The words you can see on it, and only when you press. If you mark a part first, it takes that part. Pictures, forms and passwords stay where they are.</dd></div>
            <div><dt>Where do the words go?</dt><dd>To the live chamber in a new tab, and from there to the machines that run the model, like anything you type to it. They forget a talk after ten minutes at most. This is our public floor, and holders who check its work get numbers from inside the model that can give parts of a text away. So don’t press it on your mail or your bank.</dd></div>
            <div><dt>How long may a page be?</dt><dd>Up to about 40 pages of a book. The first 700 words or so are read as soon as it lands, before you have asked. For a question about one thing on a longer page, your browser picks out the paragraphs that fit it. It does that with every word you type, and the model reads them while you type the next one.</dd></div>
            <div><dt>Which model is it?</dt><dd>OLMoE, a small open model with 7 billion parameters. GLM-5.2 is the one we are building for, and it isn’t open to ask yet. The small one gets things wrong, so under an answer about one thing you see the line of the page it comes closest to.</dd></div>
            <div><dt>Is there a way from a terminal?</dt><dd>Yes, with nothing to install. Ask a file, with a plus for every space of your question:<code>curl -T report.txt https://quorumchamber.com/ask/who+signed+it</code>Or have a web page summed up:<code>curl -s https://example.com | curl -T - https://quorumchamber.com/ask/</code>A whole novel is fine. It reads the paragraphs that fit the question. Your own manuals work too. Paste the first line once, then ask:<code>{'how() { local IFS=+; man $1 | col -bx | curl -sT - "https://quorumchamber.com/ask/$*"; }'}<br />how tar extract into another folder</code>You get the manual’s own words back.</dd></div>
            <div><dt>Does it work everywhere?</dt><dd>On most sites. A few, such as online office documents, keep their pages closed to other windows. There the new tab asks you to paste the text.</dd></div>
          </dl>
        </div>
      </main>
      <Footer />
    </>
  );
}
