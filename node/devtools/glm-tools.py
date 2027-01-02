# What GLM-4.7-Flash's published chat template and tokenizer make of conversations that carry tools, added as `tools47` to the
# cut-down tokenizer test/glm-tools.test.ts reads. Arguments arrive as OpenAI sends them, a JSON string, and are read into an
# object before the template sees them, as the published servers do.
#   pip install jinja2 tokenizers==0.23.3 && python node/devtools/glm-tools.py <tokenizer.json> <chat_template.jinja> node/test/fixtures/glm-tokenizer.json [changes.json]
import json, re, sys
from jinja2.ext import loopcontrols
from jinja2.sandbox import ImmutableSandboxedEnvironment
from tokenizers import Tokenizer
tok, full = Tokenizer.from_file(sys.argv[1]), json.load(open(sys.argv[1])); template = open(sys.argv[2]).read(); fx = json.load(open(sys.argv[3]))
env = ImmutableSandboxedEnvironment(trim_blocks=True, lstrip_blocks=True, extensions=[loopcontrols])  # as transformers sets it up
env.filters['tojson'] = lambda v, ensure_ascii=False, indent=None, separators=None, sort_keys=False: json.dumps(v, ensure_ascii=ensure_ascii, indent=indent, separators=separators, sort_keys=sort_keys)
def read(turns):
    out = []
    for m in turns:
        m = dict(m)
        if m.get('tool_calls'): m['tool_calls'] = [{**c, 'function': {**c['function'], 'arguments': json.loads(c['function']['arguments'])}} for c in m['tool_calls']]
        out.append(m)
    return out
write = lambda turns, tools: env.from_string(template).render(messages=read(turns), tools=tools, add_generation_prompt=True, enable_thinking=False)
fn = lambda name, about, props, need: {'type': 'function', 'function': {'name': name, 'description': about, 'parameters': {'type': 'object', 'properties': props, 'required': need}}}
weather = fn('get_weather', 'Weather for a city, today and the days after.', {'city': {'type': 'string'}, 'days': {'type': 'integer', 'description': 'How many days, 1 to 7'}}, ['city'])
clock = fn('local_time', 'The time now in a city.', {'city': {'type': 'string'}}, ['city'])
call = lambda i, name, args: {'id': i, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(args)}}
u = lambda c: {'role': 'user', 'content': c}; a = lambda c, calls=None: {'role': 'assistant', 'content': c, **({'tool_calls': calls} if calls else {})}
y = lambda c: {'role': 'system', 'content': c}; t = lambda i, c: {'role': 'tool', 'tool_call_id': i, 'content': c}
chats = [
    ([u('What is the weather in Zürich for 3 days?')], [weather]),
    ([y('Answer briefly.'), u('Weather and time in Oslo?'), a('', [call('c1', 'get_weather', {'city': 'Oslo', 'days': 2}), call('c2', 'local_time', {'city': 'Oslo'})]), t('c1', '{"sky": "snow", "low": -4}'), t('c2', '09:12')], [weather, clock]),
    ([u('Is it cold in Oslo?'), a('Let me check.', [call('c1', 'get_weather', {'city': 'Oslo'})]), t('c1', '{"low": -4}'), a('Yes, -4 there.'), u('And in Rome?')], [weather]),
]
fx['tools47'] = [{'turns': c, 'tools': tools, 'ids': tok.encode(write(c, tools), add_special_tokens=False).ids} for c, tools in chats]
# The tokenizer keeps the merges it had, and gets those a piece of the new texts could use, in the full file's order.
marks = re.compile('|'.join(re.escape(x['content']) for x in full['added_tokens']))
pair, parts = (lambda m: m if isinstance(m, list) else m.split(' ')), set()
for c, tools in chats:
    for piece in marks.split(write(c, tools)):
        for w, _ in tok.pre_tokenizer.pre_tokenize_str(piece): parts |= {w[i:j] for i in range(len(w)) for j in range(i + 1, len(w) + 1)}
cut, had = fx['tokenizer']['model'], {tuple(pair(m)) for m in fx['tokenizer']['model']['merges']}
old = set(cut['vocab'])
cut['merges'] = [pair(m) for m in full['model']['merges'] if tuple(pair(m)) in had or (all(p in parts for p in pair(m)) and ''.join(pair(m)) in parts)]
cut['vocab'] = {k: v for k, v in full['model']['vocab'].items() if k in cut['vocab'] or k in parts}
open(sys.argv[3], 'w').write(json.dumps(fx, ensure_ascii=False, separators=(',', ':')))
# What changed, small enough to carry back by hand: the new conversations, the words added, and each new merge with its place in the new list.
if len(sys.argv) > 4: open(sys.argv[4], 'w').write(json.dumps({'tools47': fx['tools47'], 'vocab': {k: v for k, v in cut['vocab'].items() if k not in old}, 'merges': [[i, m] for i, m in enumerate(cut['merges']) if tuple(m) not in had]}, ensure_ascii=False, separators=(',', ':')))
for c, tools in chats: print(repr(write(c, tools)))
print(len(cut['merges']), 'merges', len(cut['vocab']), 'words')
