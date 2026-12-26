import s from './RunPage.module.css';

/** The questions people type into a search box about a model, with their answers, for readers and for search engines. */
export function Asked({ asked }: { asked: [string, string][] }) {
  const ld = JSON.stringify({
    '@context': 'https://schema.org', '@type': 'FAQPage',
    mainEntity: asked.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
  }).replace(/</g, '\\u003c');
  return (
    <>
      <dl className={s.asked}>
        {asked.map(([q, a]) => <div key={q}><dt>{q}</dt><dd>{a}</dd></div>)}
      </dl>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ld }} />
    </>
  );
}
