# A very small model with Qwen3-30B-A3B's exact architecture and random weights, run through the published implementation,
# so test/qwen.test.ts can hold our floor to that code's own numbers, plus the published tokenizer cut down to a few texts.
# Every weight is a whole number times a power of two, at most 127 a row, so our int8 rows hold these exactly.
#   pip install torch transformers safetensors && python node/devtools/qwen-tiny.py <out dir>      (.github/workflows/qwen-tiny.yml)
import json, pathlib, sys
import torch, transformers
from safetensors.torch import save_file
from transformers import AutoTokenizer, Qwen3MoeConfig, Qwen3MoeForCausalLM
out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True); torch.manual_seed(30)
REPO, REVISION = 'Qwen/Qwen3-30B-A3B', 'ad44e777bcd18fa416d9da3bd8f70d33ebb85d39'
s = dict(hidden=64, inter=48, layers=3, experts=8, topK=3, heads=4, kvHeads=2, headDim=24, vocab=96, eps=1e-6, theta=1e6)
config = Qwen3MoeConfig(
    hidden_size=64, moe_intermediate_size=48, intermediate_size=128, num_hidden_layers=3, num_experts=8, num_experts_per_tok=3, num_attention_heads=4, num_key_value_heads=2,
    head_dim=24, vocab_size=96, rms_norm_eps=1e-6, rope_parameters=dict(rope_theta=1e6, rope_type='default'), norm_topk_prob=True, decoder_sparse_step=1, mlp_only_layers=[],
    attention_bias=False, use_sliding_window=False, tie_word_embeddings=False, max_position_embeddings=4096, bos_token_id=None, eos_token_id=1, pad_token_id=0)
t = {}
def mat(name, rows, cols, shift):
    w = torch.randn(rows, cols); k = torch.round(127 * w / w.abs().amax(1, keepdim=True)); t[name + '.weight'] = (k * 2.0 ** -shift).to(torch.bfloat16)
    assert torch.equal(t[name + '.weight'].float(), k * 2.0 ** -shift)
def norm(name, n): t[name + '.weight'] = (1 + 0.3 * torch.randn(n)).to(torch.bfloat16)
mat('model.embed_tokens', 96, 64, 5); mat('lm_head', 96, 64, 7); norm('model.norm', 64)
for i in range(3):
    p = f'model.layers.{i}.'; a = p + 'self_attn.'
    norm(p + 'input_layernorm', 64); norm(p + 'post_attention_layernorm', 64); norm(a + 'q_norm', 24); norm(a + 'k_norm', 24)
    mat(a + 'q_proj', 96, 64, 8); mat(a + 'k_proj', 48, 64, 8); mat(a + 'v_proj', 48, 64, 8); mat(a + 'o_proj', 64, 96, 8); mat(p + 'mlp.gate', 8, 64, 9)
    for e in range(8): q = f'{p}mlp.experts.{e}.'; mat(q + 'gate_proj', 48, 64, 8); mat(q + 'up_proj', 48, 64, 8); mat(q + 'down_proj', 64, 48, 8)
save_file(t, out / 'model.safetensors', metadata={'format': 'pt'}); config.save_pretrained(out)
model, info = Qwen3MoeForCausalLM.from_pretrained(out, dtype=torch.float32, attn_implementation='eager', output_loading_info=True)
bad = {k: [str(x) for x in v] for k, v in info.items() if v}
if bad: raise SystemExit(f'the weights did not load cleanly: {bad}')
tokens = [5, 71, 13, 13, 90, 42, 7, 64, 28, 3, 81]
with torch.no_grad(): r = model.double().eval()(torch.tensor([tokens]), output_hidden_states=True, use_cache=False)
(out / 'model.safetensors.index.json').write_text(json.dumps({'weight_map': {k: 'model.safetensors' for k in t}}))
(out / 'expected.json').write_text(json.dumps({'made_by': f'transformers {transformers.__version__}, torch {torch.__version__}', 'shape': s, 'tokens': tokens,
    'logits': [[round(v, 6) for v in row] for row in r.logits[0].tolist()]}))
print('top', r.logits[0].argmax(-1).tolist(), 'range', r.logits.min().item(), r.logits.max().item(), 'mb', (out / 'model.safetensors').stat().st_size / 1e6)

tok = AutoTokenizer.from_pretrained(REPO, revision=REVISION); full = json.loads(tok.backend_tokenizer.to_str())
texts = ["Who runs the open models?", "I'LL say it's 19,200 seats in 2026.", "\ub450 \uc0ac\ub78c\uc774 \ub098\ub220 \uac16\ub294 AI", "naïve café — 12345 🪑🪑", "a\n\n  b\t c   \nend ", "for (let i = 0; i < 48; i++) {\n    sum += w[i];\n}"]
u = lambda c: {'role': 'user', 'content': c}; a = lambda c: {'role': 'assistant', 'content': c}; y = lambda c: {'role': 'system', 'content': c}
chats = [[u('hi')], [y('Keep it short.'), u('What is a quorum?')], [u('\nname two\n'), a('One.\nTwo.'), u('and 3?')]]
ids = lambda c: [int(i) for i in tok.encode(tok.apply_chat_template(c, tokenize=False, add_generation_prompt=True, enable_thinking=False), add_special_tokens=False)]
made = {'texts': [{'text': x, 'ids': tok.encode(x, add_special_tokens=False)} for x in texts], 'chats': [{'turns': c, 'ids': ids(c)} for c in chats]}
# Only the merges a piece of these texts could ever use, in their own order: the same splits as the full file for these texts.
pre = tok.backend_tokenizer.pre_tokenizer
words = {w for x in texts + ['user\n', 'assistant\n', 'system\n', '\n', '\n\n', 'talk </think> now <|im_end|>'] + [m['role'] + '\n' + m['content'] for c in chats for m in c] for w, _ in pre.pre_tokenize_str(x)}
parts = {w[i:j] for w in words for i in range(len(w)) for j in range(i + 1, len(w) + 1)}
vocab, pair = full['model']['vocab'], lambda m: m if isinstance(m, list) else m.split(' ')
full['model']['merges'] = [m for m in full['model']['merges'] if all(p in parts for p in pair(m)) and ''.join(pair(m)) in parts]
full['model']['vocab'] = {k: v for k, v in vocab.items() if k in parts or len(k) == 1}
(out / 'qwen-tokenizer.json').write_text(json.dumps({'tokenizer': {k: full.get(k) for k in ('added_tokens', 'normalizer', 'pre_tokenizer', 'model')}, **made}, ensure_ascii=False, separators=(',', ':')))
print('tokenizer', (out / 'qwen-tokenizer.json').stat().st_size, 'template says', repr(tok.apply_chat_template(chats[2], tokenize=False, add_generation_prompt=True, enable_thinking=False)))
