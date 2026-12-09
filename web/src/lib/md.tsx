import type { ReactNode } from 'react';

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function inline(text: string, key = 'i'): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\([^)]+\))/g;
  let last = 0, m: RegExpExecArray | null, n = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('`')) out.push(<code key={`${key}${n++}`}>{t.slice(1, -1)}</code>);
    else if (t.startsWith('**')) out.push(<strong key={`${key}${n++}`}>{inline(t.slice(2, -2), `${key}${n}b`)}</strong>);
    else {
      const [, label, href] = t.match(/\[([^\]]+)\]\(([^)]+)\)/)!;
      out.push(<a key={`${key}${n++}`} className="link" href={href}>{label}</a>);
    }
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export type Heading = { level: number; text: string; id: string };

export function render(md: string, figures: Record<string, () => ReactNode> = {}): { nodes: ReactNode[]; headings: Heading[] } {
  const lines = md.replace(/\r/g, '').split('\n');
  const nodes: ReactNode[] = [];
  const headings: Heading[] = [];
  let i = 0, k = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const fig = line.match(/^<!--\s*fig:([\w-]+)\s*-->$/);
    if (fig) {
      const F = figures[fig[1]];
      if (F) nodes.push(<F key={k++} />);
      i++;
      continue;
    }
    if (line.startsWith('```')) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) body.push(lines[i++]);
      i++;
      nodes.push(<pre key={k++} className="code">{body.join('\n')}</pre>);
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const level = h[1].length, text = h[2], id = slug(text);
      headings.push({ level, text, id });
      const Tag = (`h${Math.min(level + 0, 4)}`) as 'h1' | 'h2' | 'h3' | 'h4';
      nodes.push(<Tag key={k++} id={id}>{inline(text)}</Tag>);
      i++;
      continue;
    }
    if (line.startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith('|')) {
        const cells = lines[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      const [head, ...body] = rows;
      const empty = head.every((c) => !c);
      nodes.push(
        <div key={k++} className="table-scroll">
          <table className="table">
            {!empty && <thead><tr>{head.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead>}
            <tbody>{body.map((r, ri) => <tr key={ri}>{r.map((c, j) => <td key={j}>{inline(c, `t${ri}${j}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^(-|\d+\.)\s/.test(line)) {
      const ordered = /^\d+\./.test(line);
      const items: string[] = [];
      while (i < lines.length && /^(-|\d+\.)\s/.test(lines[i])) {
        let item = lines[i].replace(/^(-|\d+\.)\s+/, '');
        i++;
        while (i < lines.length && /^\s{2,}\S/.test(lines[i])) item += ' ' + lines[i++].trim();
        items.push(item);
      }
      const L = ordered ? 'ol' : 'ul';
      nodes.push(<L key={k++}>{items.map((it, j) => <li key={j}>{inline(it, `l${j}`)}</li>)}</L>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#|```|\||-\s|\d+\.\s|<!--)/.test(lines[i])) para.push(lines[i++]);
    nodes.push(<p key={k++}>{inline(para.join(' '))}</p>);
  }
  return { nodes, headings };
}
