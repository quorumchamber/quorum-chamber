// The table on /table/ as a program would ask for it, with the columns somebody named there.
import { API } from './floor.ts';
import { ASK } from './table.ts';

/** In lines a code box has room for: a line's end reads like a blank. */
const wrapped = ASK.replace(/(.{45,68}) /g, '$1\n');
const MODEL = 'OLMoE-1B-7B-0125-Instruct', quote = (t: string) => JSON.stringify(t);
const TAKEN = new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield copy json dict schema construct validate fields'.split(' '));
/** Columns as the fields of a Python class. What can't be a name there goes by one that can. */
export function fieldsOf(columns: readonly string[]): string[] {
  const had = new Set<string>();
  return columns.map((c, i) => {
    let name = c.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (!/^[a-z]/.test(name) || name.startsWith('model_') || TAKEN.has(name)) name = `field_${i + 1}`;
    while (had.has(name)) name += `_${i + 1}`;
    had.add(name);
    return name === c ? `${name}: str` : `${name}: str = Field(alias=${quote(c)})`;
  });
}
/** Where a file goes to come back as a table. The names stand in the address, so nothing in one may mean anything to a shell or an address. */
export const fileUrl = (columns: readonly string[]) => `https://quorumchamber.com/ask/table/${columns.map((c) => encodeURIComponent(c.replace(/,/g, ' ').replace(/\s+/g, ' ').trim()).replace(/%20/g, '+').replace(/[!'()*~]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`)).join(',')}`;

export const CODE: Record<string, (columns: readonly string[]) => string> = {
  Terminal: (columns) => `# Your note in a file. It goes to our demo: no secrets.
curl -T note.txt ${fileUrl(columns)}

# The same for Excel or Numbers
curl -sfT note.txt ${fileUrl(columns)}.csv > table.csv

# On a Mac, whatever you copied last
pbpaste | curl -sT - ${fileUrl(columns)}`,
  Python: (columns) => {
    const fields = fieldsOf(columns), renamed = fields.some((f) => f.includes('Field('));
    return `from openai import OpenAI
from pydantic import BaseModel${renamed ? ', Field' : ''}

class Row(BaseModel):
${fields.map((f) => `    ${f}`).join('\n')}

class Table(BaseModel):
    rows: list[Row]

quorum = OpenAI(base_url="${API}", api_key="none")
note = """Paste your text here"""
ask = """${wrapped}"""

answer = quorum.chat.completions.parse(
    model="${MODEL}",
    messages=[{"role": "user", "content": note + "\\n\\n" + ask}],
    response_format=Table,
)
for row in answer.choices[0].message.parsed.rows:
    print(row)`;
  },
  JavaScript: (columns) => `import OpenAI from 'openai';

const quorum = new OpenAI({ baseURL: '${API}', apiKey: 'none' });
const note = \`Paste your text here\`;
const columns = [${columns.map(quote).join(', ')}];
const fields = Object.fromEntries(columns.map((c) => [c, { type: 'string' }]));
const ask = \`${wrapped}\`;

const answer = await quorum.chat.completions.create({
  model: '${MODEL}',
  messages: [{ role: 'user', content: \`\${note}\\n\\n\${ask}\` }],
  response_format: {
    type: 'json_schema',
    json_schema: {
      name: 'rows',
      schema: { type: 'array', items: { type: 'object', properties: fields } },
    },
  },
});
const rows = JSON.parse(answer.choices[0].message.content);`,
};
