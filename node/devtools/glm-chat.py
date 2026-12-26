# What a model's published chat template and tokenizer make of a few conversations, added to the cut-down tokenizer that
# test/glm-chat.test.ts reads. GLM-5.2, GLM-5.4 and GLM-4.7-Flash share one tokenizer file; only the templates differ.
# Ling-3.0 has its own, which is cut down here, with the texts the GLM one is tested on.
#   pip install jinja2 tokenizers==0.23.3 && python node/devtools/glm-chat.py <tokenizer.json> <chat_template.jinja> node/test/fixtures/glm-tokenizer.json <5.4 or 4.7>
#   … node/test/fixtures/ling-tokenizer.json ling
import json, os, sys
from jinja2.ext import loopcontrols
from jinja2.sandbox import ImmutableSandboxedEnvironment
from tokenizers import Tokenizer
KEY, ASK = {'5.4': ('chats54', dict(reasoning_effort='low')), '4.7': ('chats47', dict(enable_thinking=False)), 'ling': ('chats', dict(enable_thinking=False))}[sys.argv[4]]
tok, full = Tokenizer.from_file(sys.argv[1]), json.load(open(sys.argv[1])); template = open(sys.argv[2]).read()
if os.path.exists(sys.argv[3]): fx = json.load(open(sys.argv[3]))
else:
    texts = [t['text'] for t in json.load(open(os.path.join(os.path.dirname(sys.argv[3]), 'glm-tokenizer.json')))['texts']] + ['<role>HUMAN</role> 12 3']
    kept = {k: full['model'].get(k) for k in ('type', 'ignore_merges')} | {'merges': [], 'vocab': {k: v for k, v in full['model']['vocab'].items() if len(k) == 1 and v < 256 + 32}}
    marks = [a for a in full['added_tokens'] if a['content'] in ('<|startoftext|>', '<|endoftext|>', '<|role_end|>', '<think>', '</think>', '<role>', '</role>')]
    fx = {'tokenizer': {'added_tokens': marks, 'normalizer': full['normalizer'], 'pre_tokenizer': full['pre_tokenizer'], 'model': kept}, 'texts': [{'text': t, 'ids': tok.encode(t, add_special_tokens=False).ids} for t in texts]}
env = ImmutableSandboxedEnvironment(trim_blocks=True, lstrip_blocks=True, extensions=[loopcontrols])  # as transformers sets it up
env.filters['tojson'] = lambda v, ensure_ascii=False: json.dumps(v, ensure_ascii=ensure_ascii)
write = lambda turns: env.from_string(template).render(messages=turns, add_generation_prompt=True, **ASK)
u = lambda c: {'role': 'user', 'content': c}; a = lambda c: {'role': 'assistant', 'content': c}; y = lambda c: {'role': 'system', 'content': c}
chats = [[y('Answer briefly.'), u('What is a quorum?'), a('The fewest members who can decide.\n'), u('And a seat?')], [u('What is a quorum?')]]
fx[KEY] = [{'turns': c, 'ids': tok.encode(write(c), add_special_tokens=False).ids} for c in chats]
# The tokenizer keeps the merges it had, and gets those a piece of the new texts could use, in the full file's order.
pair, parts = (lambda m: m if isinstance(m, list) else m.split(' ')), set()
for text in ['Reasoning Effort: Low', 'detailed thinking off', 'SYSTEM', 'HUMAN', 'ASSISTANT'] + [t['text'] for t in fx['texts']] + [m['content'] for c in chats for m in c]:
    for w, _ in tok.pre_tokenizer.pre_tokenize_str(text): parts |= {w[i:j] for i in range(len(w)) for j in range(i + 1, len(w) + 1)}
cut, had = fx['tokenizer']['model'], {tuple(pair(m)) for m in fx['tokenizer']['model']['merges']}
cut['merges'] = [pair(m) for m in full['model']['merges'] if tuple(pair(m)) in had or (all(p in parts for p in pair(m)) and ''.join(pair(m)) in parts)]
cut['vocab'] = {k: v for k, v in full['model']['vocab'].items() if k in cut['vocab'] or k in parts}
open(sys.argv[3], 'w').write(json.dumps(fx, ensure_ascii=False, separators=(',', ':')))
print(repr(write(chats[0])), len(cut['merges']), 'merges')
