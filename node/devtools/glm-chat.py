# What a GLM's published chat template and tokenizer make of a few conversations, added to the cut-down tokenizer that
# test/glm-chat.test.ts reads. GLM-5.2, GLM-5.4 and GLM-4.7-Flash share one tokenizer file; only the templates differ.
#   pip install jinja2 tokenizers==0.23.3 && python node/devtools/glm-chat.py <tokenizer.json> <chat_template.jinja> node/test/fixtures/glm-tokenizer.json <5.4 or 4.7>
import json, sys
from jinja2.ext import loopcontrols
from jinja2.sandbox import ImmutableSandboxedEnvironment
from tokenizers import Tokenizer
KEY, ASK = {'5.4': ('chats54', dict(reasoning_effort='low')), '4.7': ('chats47', dict(enable_thinking=False))}[sys.argv[4]]
tok, full = Tokenizer.from_file(sys.argv[1]), json.load(open(sys.argv[1])); template, fx = open(sys.argv[2]).read(), json.load(open(sys.argv[3]))
env = ImmutableSandboxedEnvironment(trim_blocks=True, lstrip_blocks=True, extensions=[loopcontrols])  # as transformers sets it up
env.filters['tojson'] = lambda v, ensure_ascii=False: json.dumps(v, ensure_ascii=ensure_ascii)
write = lambda turns: env.from_string(template).render(messages=turns, add_generation_prompt=True, **ASK)
u = lambda c: {'role': 'user', 'content': c}; a = lambda c: {'role': 'assistant', 'content': c}; y = lambda c: {'role': 'system', 'content': c}
chats = [[y('Answer briefly.'), u('What is a quorum?'), a('The fewest members who can decide.\n'), u('And a seat?')], [u('What is a quorum?')]]
fx[KEY] = [{'turns': c, 'ids': tok.encode(write(c), add_special_tokens=False).ids} for c in chats]
# The tokenizer keeps the merges it had, and gets those a piece of the new texts could use, in the full file's order.
pair, parts = (lambda m: m if isinstance(m, list) else m.split(' ')), set()
for text in ['Reasoning Effort: Low'] + [m['content'] for c in chats for m in c]:
    for w, _ in tok.pre_tokenizer.pre_tokenize_str(text): parts |= {w[i:j] for i in range(len(w)) for j in range(i + 1, len(w) + 1)}
cut, had = fx['tokenizer']['model'], {tuple(pair(m)) for m in fx['tokenizer']['model']['merges']}
cut['merges'] = [pair(m) for m in full['model']['merges'] if tuple(pair(m)) in had or (all(p in parts for p in pair(m)) and ''.join(pair(m)) in parts)]
cut['vocab'] = {k: v for k, v in full['model']['vocab'].items() if k in cut['vocab'] or k in parts}
open(sys.argv[3], 'w').write(json.dumps(fx, ensure_ascii=False, separators=(',', ':')))
print(repr(write(chats[0])), len(cut['merges']), 'merges')
