// Turns the documents of a code project into plain text that a question can be looked up in: a paragraph a line, every command next to the sentence it belongs to.

/** Marks, links and tags off a line of Markdown or HTML. What a link says stays, and where it goes when that is out of the project. */
const bare = (t: string) => t
  .replace(/<!--[\s\S]{0,2000}?-->/g, ' ')
  .replace(/\[!\[[^\]]{0,300}\]\([^)]{0,900}\)\]\([^)]{0,900}\)|\[!\[[^\]]{0,300}\]\[[^\]]{0,300}\]\](?:\[[^\]]{0,300}\]|\([^)]{0,900}\))|!\[[^\]]{0,300}\](?:\([^)]{0,900}\)|\[[^\]]{0,300}\])/g, ' ')
  .replace(/\[([^\][]{1,400})\]\((https?:\/\/[^)\s]{1,900})[^)]{0,300}\)/g, (_, says: string, to: string) => (to.includes(says) || says.includes(to) ? to : `${says} (${to})`))
  .replace(/\[([^\][]{1,400})\](?:\([^)]{0,900}\)|\[[^\]]{0,300}\])/g, '$1')
  .replace(/:[a-z:]{2,20}:`([^`<]{1,200}?)\s*(?:<[^`>]{0,200}>)?`/g, '$1').replace(/`([^`<]{1,200}?)\s*<(https?:\/\/[^`>\s]{1,900})>`_{1,2}/g, '$1 ($2)')
  .replace(/<(https?:\/\/[^>\s]{1,900})>/g, '$1').replace(/<\/?[a-z][^>]{0,900}>/gi, ' ')
  .replace(/(\*\*|__)(?=\S)(.{0,400}?\S)\1/g, '$2').replace(/(^|\s)[*_](?=\S)([^*_]{0,400}\S)[*_](?=[\s.,;:!?)]|$)/g, '$1$2').replace(/``?([^`]{1,400})``?/g, '$1').replace(/\\([\\`*_{}[\]()#+.!&|<>-])/g, '$1')
  .replace(/&nbsp;|&middot;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/[\t ]+/g, ' ').trim();

/** The longest piece of code that goes with its sentence. */
const CODE = 420;

export function prose(source: string): string {
  const lines = source.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').replace(/^---\n[\s\S]*?\n---\n/, '').split('\n'), out: string[] = []; let part: string[] = [], code: string[] | null = null, fence = '';
  const flush = () => { const t = bare(part.join(' ')); part = []; if (t) out.push(t); };
  const head = (t: string) => { flush(); const says = bare(t.replace(/\s#+\s*$/, '')).replace(/=/g, ' ').trim(); if (says) out.push(`=== ${says} ===`); };
  /** Code stands behind the sentence above it, so whoever finds one has the other. */
  const put = (c: string[]) => { const t = c.map((l) => l.trim()).filter(Boolean).join(' · ').slice(0, CODE); if (!t) return; if (out.length && !/^=== /.test(out.at(-1)!) && out.at(-1)!.length < 600) out.push(`${out.pop()} ${t}`); else out.push(`${out.at(-1)?.replace(/^=== | ===$/g, '') ?? ''}: ${t}`.replace(/^: /, '')); };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], t = l.trim(), f = /^(`{3,}|~{3,})/.exec(t);
    if (code) { if (f && t.startsWith(fence) && !t.slice(fence.length).trim()) { put(code); code = null; } else code.push(l); continue; }
    if (f) { flush(); code = []; fence = f[1]; continue; }
    if (!t) { flush(); continue; }
    // reStructuredText: code stands indented under a line that says so, its links are listed under the text, and a note begins with its kind.
    if (/^\.\. (?:code-block|code|sourcecode|parsed-literal|prompt)::/.test(t) || /^::$/.test(t)) { flush(); const deep = l.search(/\S/), c: string[] = []; while (i + 1 < lines.length && (!lines[i + 1].trim() || lines[i + 1].search(/\S/) > deep)) c.push(lines[++i]); put(c.filter((x) => !/^\s*:[a-z-]+:/.test(x))); continue; }
    if (/^\.\. (?:_[^:]{1,120}:|(?:image|figure|toctree|index|highlight|module|currentmodule|include|contents|raw)::)/.test(t)) { flush(); const deep = l.search(/\S/); while (i + 1 < lines.length && (!lines[i + 1].trim() || lines[i + 1].search(/\S/) > deep)) i++; continue; }
    const kind = /^\.\. [a-z-]{3,30}::\s*(.*)$/.exec(t); if (kind) { flush(); if (kind[1]) part.push(kind[1]); continue; }
    if (!part.length && /^(?: {4}|\t)/.test(l) && !/^\s*(?:[-*+]|\d+[.)])\s/.test(l) && (!i || !lines[i - 1].trim())) { const c: string[] = []; while (i < lines.length && (/^(?: {4}|\t)/.test(lines[i]) || !lines[i].trim())) c.push(lines[i++]); i--; put(c); continue; }
    const h = /^#{1,6}\s+(.+)/.exec(t) ?? /^<h[1-6][^>]*>(.+)<\/h[1-6]>$/i.exec(t); if (h) { head(h[1]); continue; }
    // A table of contents only says every heading twice.
    if (/^(?:[-*+•]|\d{1,3}[.)])\s+\[.+\]\(#[^)]*\)$/.test(t)) { flush(); continue; }
    // A line with a rule of signs under it is a heading too.
    if (!part.length && /^([=\-~^"*+#])\1{2,}$/.test(lines[i + 1]?.trim() ?? '') && t.length < 90 && lines[i + 1].trim().length >= Math.min(t.length, 8) - 2) { head(t); i++; continue; }
    if (/^([=\-~^*_+#])(?:\s*\1){2,}$/.test(t) || /^\[[^\]]+\]:\s*\S/.test(t) || /^\|?[\s:|-]+\|[\s:|-]*$/.test(t)) { flush(); continue; }
    if (/^(?:[-*+•]|\d{1,3}[.)])\s/.test(t) || t.startsWith('|')) { flush(); part.push(t.replace(/^[*+•]\s/, '- ').replace(/^\||\|$/g, '').replace(/\s*\|\s*/g, ', ')); continue; }
    part.push(t.replace(/^>\s?/, ''));
  }
  if (code) put(code); flush();
  return out.join('\n');
}

const NAMED = ['readme', 'install', 'installation', 'building', 'build', 'usage', 'faq', 'contributing', 'security', 'architecture', 'design', 'todo'];
const isDoc = (path: string) => /\.(md|mdx|markdown|rst|txt|adoc)$/i.test(path) || /^(readme|install|building|contributing|(un)?licen[sc]e([-_.][\w.-]{1,20})?|copying|notice|authors|faq|todo|history|changes)$/i.test(path.slice(path.lastIndexOf('/') + 1));
/** The name and the first lines of a license say which one it is. */
export const isLicense = (path: string) => /^((un)?licen[sc]e|copying|notice)/i.test(path.slice(path.lastIndexOf('/') + 1));
/** Which license a file holds, by the sentences every copy of it has. Most of them never say their own name. */
export function licenseOf(text: string): string | null {
  const t = text.replace(/[^\p{L}\p{N}]+/gu, ' ').toLowerCase().trim(), has = (x: string) => t.includes(x), opens = (x: string) => t.slice(0, 500).includes(x), version = /version (\d(?: \d(?!\d))?)/.exec(t)?.[1].replace(' ', '.') ?? '';
  // A project that offers a choice of several says so in its own words.
  if (has('server side public license') || has('at your option under') || has('dual licensed') || has('except as contained in this notice')) return null;
  if (opens('gnu affero general public license')) return 'the GNU AGPL, version 3'; if (opens('gnu lesser general public license')) return `the GNU LGPL, version ${version}`; if (opens('gnu general public license')) return `the GNU GPL, version ${version}`;
  if (opens('apache license')) return 'the Apache License 2.0'; if (opens('mozilla public license')) return 'the Mozilla Public License 2.0'; if (has('this is free and unencumbered software released into the public domain')) return 'the Unlicense, so it is in the public domain';
  if (has('redistribution and use in source and binary forms')) return `the BSD ${has('neither the name') || has('names of its contributors') ? '3-Clause' : '2-Clause'} license`;
  if (has('permission is hereby granted free of charge to any person obtaining a copy')) return 'the MIT license';
  if (/permission to use copy modify and (or )?distribute this software for any purpose with or without fee/.test(t)) return has('provided that') ? 'the ISC license' : 'the 0BSD license';
  if (opens('cc0 1 0 universal')) return 'CC0 1.0, so it is in the public domain'; if (opens('attribution 4 0 international')) return 'CC BY 4.0'; if (has('creative commons')) return null;
  return opens('public domain') ? 'no license, because it is in the public domain' : null;
}
/** What to read of a project to answer questions about it, the likeliest first: its README, what else stands at the top, then its documentation. */
export function docs(files: { path: string; size: number }[], most = 40): string[] {
  const rank = ({ path }: { path: string }) => {
    const deep = path.split('/').length - 1, name = path.slice(path.lastIndexOf('/') + 1).toLowerCase(), k = NAMED.indexOf(name.replace(/\.[a-z]+$/, '')), dir = path.toLowerCase();
    // Tests, examples and texts in other languages answer few questions about a project.
    if (/(^|\/)(tests?|fixtures?|node_modules|vendor|third[_-]?party|examples?|\.github|deps|translations?|i18n|locales?)\//.test(dir) || /readme[._-](?!en)[a-z]{2}([._-][a-z]{2,4})?\.(md|rst|txt)$|\.[a-z]{2}([-_][a-z]{2,4})?\.md$/.test(dir) && !/\.en\.md$/.test(dir)) return Infinity;
    // What changed in every version since the start is about the old ones, and how people behave is no part of the code.
    if (/^(changelog|changes|history|news|releases?|code[_-]of[_-]conduct)\b/.test(name)) return Infinity;
    // The license is read before anything else, so that no pile of documentation comes in its place.
    if (isLicense(path)) return deep ? Infinity : -99;
    if (/^(notice|authors)/.test(name)) return deep ? Infinity : 30;
    return (k === 0 ? 0 : k > 0 ? 10 : 20) + deep * 12 - (/^(docs?|documentation)\//.test(dir) ? 9 : 0);
  };
  return files.filter((f) => isDoc(f.path) && f.size > 0 && f.size < 600_000).map((f) => ({ f, r: rank(f) })).filter((x) => x.r < 60).sort((a, b) => a.r - b.r || a.f.path.localeCompare(b.f.path)).slice(0, most).map((x) => x.f.path);
}

/** Letters taken of all of it, as many as of a web page (grab.ts), and of a license. */
const MOST = 120_000, LICENSE = 700;
/** The documents one after the other, the likeliest first, until there are enough. */
export async function told(paths: string[], get: (path: string) => Promise<string>): Promise<string> {
  const got: string[] = [], whole: string[] = []; let at = 0;
  const enough = () => { let n = 0; for (const t of got) { if (t === undefined) return false; if ((n += t.length) >= MOST) return true; } return false; };
  await Promise.all(Array.from({ length: 8 }, async () => { while (at < paths.length && !enough()) { const i = at++, t = whole[i] = await get(paths[i]).catch(() => ''); got[i] = !t ? '' : isLicense(paths[i]) ? `The license, from the file ${paths[i]}: ${prose(t).replace(/^=== | ===$/gm, '').replace(/\s+/g, ' ').slice(0, LICENSE)}` : prose(t); } }));
  // Which license it is goes first: what a text begins with is in front of the model with every question.
  const each = new Map<string, string>(); paths.forEach((p, i) => { const l = isLicense(p) && got[i] ? licenseOf(whole[i]) : null; if (l && !each.has(l)) each.set(l, p); });
  const named = [...each], own = named.length > 1 ? `This project comes with ${named.length} licenses: ${named.map(([l, p]) => `${l}, in its file ${p}`).join(', and ')}.`
    : named.length ? `This project is under ${named[0][0]}. That is what its file ${named[0][1]} says.` : got.filter((t, i) => t && isLicense(paths[i])).join('\n'), rest = got.filter((t, i) => t && !isLicense(paths[i])).join('\n');
  return [own, rest.slice(0, MOST - own.length)].filter(Boolean).join('\n');
}
