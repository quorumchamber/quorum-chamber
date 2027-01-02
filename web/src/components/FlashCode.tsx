'use client';

import { useState } from 'react';
import s from './CallIt.module.css';

const BASE = 'https://quorumchamber.com/glm/v1', MODEL = 'GLM-4.7-Flash', ASK = 'Why do big open models use experts?';
const CODE: Record<string, string> = {
  Python: `from openai import OpenAI

glm = OpenAI(
    base_url="${BASE}",
    api_key="none",
)
ask = {"role": "user", "content": "${ASK}"}

answer = glm.chat.completions.create(
    model="${MODEL}",
    messages=[ask],
    stream=True,
)
for piece in answer:
    print(piece.choices[0].delta.content or "", end="", flush=True)`,
  JavaScript: `import OpenAI from 'openai';

const glm = new OpenAI({
  baseURL: '${BASE}',
  apiKey: 'none',
});
const ask = { role: 'user', content: '${ASK}' };

const answer = await glm.chat.completions.create({
  model: '${MODEL}',
  messages: [ask],
  stream: true,
});
for await (const piece of answer) {
  process.stdout.write(piece.choices[0].delta.content ?? '');
}`,
  Tools: `import json
from openai import OpenAI

glm = OpenAI(
    base_url="${BASE}",
    api_key="none",
)
weather = {"type": "function", "function": {
    "name": "get_weather",
    "description": "Today's weather in a city",
    "parameters": {"type": "object",
        "properties": {"city": {"type": "string"}},
        "required": ["city"]}}}
chat = [{"role": "user", "content": "Do I need a coat in Oslo?"}]

while True:
    said = glm.chat.completions.create(
        model="${MODEL}", messages=chat, tools=[weather],
    ).choices[0].message
    chat.append(said)
    if not said.tool_calls:
        break
    for call in said.tool_calls:
        city = json.loads(call.function.arguments)["city"]
        chat.append({"role": "tool", "tool_call_id": call.id,
            "content": json.dumps({"city": city, "low_c": -4})})
print(said.content)`,
  'AI SDK': `import { createOpenAICompatible }
  from '@ai-sdk/openai-compatible';
import { generateText, tool, stepCountIs } from 'ai';
import { z } from 'zod';

const glm = createOpenAICompatible({
  name: 'quorum',
  baseURL: '${BASE}',
  apiKey: 'none',
});
const get_weather = tool({
  description: "Today's weather in a city",
  inputSchema: z.object({ city: z.string() }),
  execute: async ({ city }) => ({ city, low_c: -4 }),
});

const { text } = await generateText({
  model: glm('${MODEL}'),
  prompt: 'Do I need a coat in Oslo today?',
  tools: { get_weather },
  stopWhen: stepCountIs(5),
});
console.log(text);`,
  HTTP: `curl ${BASE}/chat/completions \\
  -H 'content-type: application/json' \\
  -d '{
    "model": "${MODEL}",
    "messages": [{
      "role": "user",
      "content": "${ASK}"
    }]
  }'`,
};

/** GLM-4.7-Flash from somebody's own program: OpenAI's client as it is, with our address in it. */
export function FlashCode() {
  const [lang, setLang] = useState('Python'), [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(CODE[lang]); setCopied(true); window.setTimeout(() => setCopied(false), 1600); } catch { setCopied(false); }
  };
  return (
    <section className={s.call} id="code">
      <div className={s.box}>
        <div className={s.bar}>
          {Object.keys(CODE).map((k) => <button key={k} type="button" className={s.tab} aria-pressed={k === lang} onClick={() => { setLang(k); setCopied(false); }}>{k}</button>)}
          <button type="button" className={s.copy} onClick={copy} aria-label={`Copy the ${lang} code`}>{copied ? 'Copied' : 'Copy'}</button>
        </div>
        <pre className={s.code} tabIndex={0}><code>{CODE[lang]}</code></pre>
      </div>
      <div>
        <h2 className="display">Call it from your own code.</h2>
        <p className="lede">The same GLM-4.7-Flash, behind the chat format OpenAI&rsquo;s library speaks. Change the base URL and it answers, streaming word by word.</p>
        <ul className={s.facts}>
          <li><b>Address</b><span><span className="mono">quorumchamber.com/glm/v1</span>, for chat completions.</span></li>
          <li><b>Model</b><span><span className="mono">{MODEL}</span>, about 30B parameters, MIT license.</span></li>
          <li><b>Tools</b><span>OpenAI&rsquo;s <span className="mono">tools</span> and <span className="mono">tool_choice</span>, written in GLM&rsquo;s own template, and JSON schemas in <span className="mono">response_format</span>.</span></li>
          <li><b>Key</b>Any text will do. There are no accounts.</li>
          <li><b>Room</b>Two answers at a time on our one server, with the rest waiting in line.</li>
        </ul>
      </div>
    </section>
  );
}
