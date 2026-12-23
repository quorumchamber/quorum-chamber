# A very small model with GLM-5.4's exact architecture and random weights, run through the published implementation, so
# test/glm-loop.test.ts can hold our floor to that code's own numbers. Written to node/test/fixtures/glm-loop-tiny.
# The epsilon is large and the second lap's window short on purpose: at the real sizes neither would show in ten tokens.
#   python node/devtools/glm-loop-tiny.py <out dir>      (.github/workflows/glm-tiny.yml)
import json, pathlib, sys
import torch, transformers
from safetensors.torch import save_file
from transformers.models.glm_loop.configuration_glm_loop import GlmLoopTextConfig
from transformers.models.glm_loop.modeling_glm_loop import GlmLoopForCausalLM
out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True); torch.manual_seed(54)
N, DENSE, EPS, loop = 6, 1, 1e-2, dict(before=2, layers=3, laps=2, window=3)
s = dict(hidden=64, heads=4, qRank=32, kvRank=16, nope=12, rope=8, value=16, theta=8e6, eps=EPS, innerEps=EPS, wide=128, inter=64, experts=8, called=2, scale=2.5, layers=N, dense=DENSE, vocab=96, window=2048, loop=loop)
kinds = ['full', 'shared', 'full', 'shared', 'full', 'shared']
config = GlmLoopTextConfig(
    hidden_size=64, num_attention_heads=4, num_key_value_heads=4, q_lora_rank=32, kv_lora_rank=16, qk_nope_head_dim=12, qk_rope_head_dim=8, v_head_dim=16,
    rope_parameters=dict(rope_theta=8e6, rope_type='default', partial_rotary_factor=1.0, mrope_section=[1, 1, 2]), rms_norm_eps=EPS, intermediate_size=128, moe_intermediate_size=64, n_routed_experts=8, n_shared_experts=1,
    num_experts_per_tok=2, routed_scaling_factor=2.5, norm_topk_prob=True, n_group=1, topk_group=1, num_hidden_layers=N, first_k_dense_replace=DENSE, vocab_size=96,
    loop_prelude_layers=loop['before'], loop_layers=loop['layers'], loop_cycles=loop['laps'], loop_coda_layers=N - loop['before'] - loop['layers'], loop_swa_window=loop['window'],
    mlp_layer_types=['dense'] * DENSE + ['sparse'] * (N - DENSE), indexer_types=kinds, index_topk=2048, index_n_heads=2, index_head_dim=16,
    num_nextn_predict_layers=0, attention_bias=False, tie_word_embeddings=False, max_position_embeddings=4096, pad_token_id=0, eos_token_id=1, bos_token_id=None)
t = {}
def mat(name, rows, cols, gain=1.0): t[name + '.weight'] = (torch.randn(rows, cols) * gain / cols ** 0.5).to(torch.bfloat16)
def norm(name, n): t[name + '.weight'] = (1 + 0.3 * torch.randn(n)).to(torch.bfloat16)
def mlp(name, inter): mat(name + '.gate_proj', inter, 64, 1.5); mat(name + '.up_proj', inter, 64, 1.5); mat(name + '.down_proj', 64, inter, 1.5)
P = 'model.language_model.'
mat(P + 'embed_tokens', 96, 64, 8); mat('lm_head', 96, 64, 2); norm(P + 'norm', 64)
for lap in range(2): mat(f'loop_region_gate_1_{lap}', 1, 64, 2); t[f'loop_region_gate_1_{lap}.bias'] = (0.5 * torch.randn(1)).to(torch.bfloat16)
for i in range(N):
    p = f'{P}layers.{i}.'; a = p + 'self_attn.'
    norm(p + 'input_layernorm', 64); norm(p + 'post_attention_layernorm', 64)
    mat(a + 'q_a_proj', 32, 64); norm(a + 'q_a_layernorm', 32); mat(a + 'q_b_proj', 4 * 20, 32, 2); mat(a + 'kv_a_proj_with_mqa', 24, 64); norm(a + 'kv_a_layernorm', 16); mat(a + 'kv_b_proj', 4 * 28, 16, 2); mat(a + 'o_proj', 64, 64, 2)
    if kinds[i] == 'full':
        mat(a + 'indexer.wq_b', 32, 32); mat(a + 'indexer.wk', 16, 64); mat(a + 'indexer.weights_proj', 2, 64); norm(a + 'indexer.k_norm', 16); t[a + 'indexer.k_norm.bias'] = (0.1 * torch.randn(16)).to(torch.bfloat16)
    if i < DENSE: mlp(p + 'mlp', 128); continue
    mlp(p + 'mlp.shared_experts', 64); mat(p + 'mlp.gate', 8, 64, 1.5); t[p + 'mlp.gate.e_score_correction_bias'] = 0.2 * torch.randn(8)
    for e in range(8): mlp(f'{p}mlp.experts.{e}', 64)
save_file(t, out / 'model.safetensors', metadata={'format': 'pt'})
# The published names, as the library's own text-only model calls them (conversion_mapping.py, glm_loop).
theirs = pathlib.Path(sys.argv[1] + '-hf'); theirs.mkdir(exist_ok=True)
save_file({k.replace(P, 'model.').replace('loop_region_gate_1_', 'model.loop_damp_gates.'): v for k, v in t.items()}, theirs / 'model.safetensors', metadata={'format': 'pt'}); config.save_pretrained(theirs)
model, info = GlmLoopForCausalLM.from_pretrained(theirs, dtype=torch.float32, attn_implementation='eager', output_loading_info=True)
bad = {k: [str(x) for x in v] for k, v in info.items() if v}
if bad: raise SystemExit(f'the weights did not load cleanly: {bad}')
tokens, after, calls = [5, 71, 13, 13, 90, 42, 7, 64, 28, 3, 55, 71], [], []
for i, layer in enumerate(model.model.layers):
    layer.register_forward_hook(lambda m, a, r, i=i: after.append(dict(layer=i, last=[round(v, 6) for v in r[0][0, -1].tolist()])))
    if i >= DENSE: layer.mlp.gate.register_forward_hook(lambda m, a, r, i=i: calls.append(dict(layer=i, last=sorted(r[2][-1].tolist()))))
with torch.no_grad(): r = model.eval()(torch.tensor([tokens]), use_cache=False)
(out / 'model.safetensors.index.json').write_text(json.dumps({'weight_map': {k: 'model.safetensors' for k in t}}))
(out / 'expected.json').write_text(json.dumps({'made_by': f'transformers {transformers.__version__} (PR 52355), torch {torch.__version__}', 'shape': s, 'tokens': tokens,
    'after': after, 'calls': calls, 'logits': [[round(v, 6) for v in row] for row in r.logits[0].tolist()]}))
print('top', r.logits[0].argmax(-1).tolist(), 'range', r.logits.min().item(), r.logits.max().item(), 'mb', (out / 'model.safetensors').stat().st_size / 1e6, 'order', [a['layer'] for a in after])
