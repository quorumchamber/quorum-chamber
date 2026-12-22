# A very small model with GLM-5.2's exact architecture and random weights, run through the published implementation, so
# test/glm-floor.test.ts can hold our floor to that code's own numbers. Written to node/test/fixtures/glm-tiny.
#   pip install torch transformers safetensors && python node/devtools/glm-tiny.py <out dir>      (.github/workflows/glm-tiny.yml)
import json, pathlib, sys
import torch, transformers
from safetensors.torch import save_file
from transformers import GlmMoeDsaConfig, GlmMoeDsaForCausalLM
out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True); torch.manual_seed(52)
s = dict(hidden=64, heads=4, qRank=32, kvRank=16, nope=12, rope=8, value=16, theta=8e6, eps=1e-5, wide=128, inter=64, experts=8, called=2, scale=2.5, layers=3, dense=1, vocab=96, window=2048)
config = GlmMoeDsaConfig(
    hidden_size=64, num_attention_heads=4, num_key_value_heads=4, q_lora_rank=32, kv_lora_rank=16, qk_nope_head_dim=12, qk_rope_head_dim=8, v_head_dim=16,
    rope_parameters=dict(rope_theta=8e6, rope_type='default'), rms_norm_eps=1e-5, intermediate_size=128, moe_intermediate_size=64, n_routed_experts=8, n_shared_experts=1,
    num_experts_per_tok=2, routed_scaling_factor=2.5, norm_topk_prob=True, n_group=1, topk_group=1, num_hidden_layers=3, first_k_dense_replace=1, vocab_size=96,
    mlp_layer_types=['dense', 'sparse', 'sparse'], indexer_types=['full', 'shared', 'full'], index_topk=2048, index_n_heads=2, index_head_dim=16,
    num_nextn_predict_layers=0, attention_bias=False, tie_word_embeddings=False, max_position_embeddings=4096, pad_token_id=0, eos_token_id=1, bos_token_id=None)
t = {}
def mat(name, rows, cols, gain=1.0): t[name + '.weight'] = (torch.randn(rows, cols) * gain / cols ** 0.5).to(torch.bfloat16)
def norm(name, n): t[name + '.weight'] = (1 + 0.3 * torch.randn(n)).to(torch.bfloat16)
def mlp(name, inter): mat(name + '.gate_proj', inter, 64, 1.5); mat(name + '.up_proj', inter, 64, 1.5); mat(name + '.down_proj', 64, inter, 1.5)
mat('model.embed_tokens', 96, 64, 8); mat('lm_head', 96, 64, 2); norm('model.norm', 64)
for i in range(3):
    p = f'model.layers.{i}.'; a = p + 'self_attn.'
    norm(p + 'input_layernorm', 64); norm(p + 'post_attention_layernorm', 64)
    mat(a + 'q_a_proj', 32, 64); norm(a + 'q_a_layernorm', 32); mat(a + 'q_b_proj', 4 * 20, 32, 2); mat(a + 'kv_a_proj_with_mqa', 24, 64); norm(a + 'kv_a_layernorm', 16); mat(a + 'kv_b_proj', 4 * 28, 16, 2); mat(a + 'o_proj', 64, 64, 2)
    if config.indexer_types[i] == 'full':
        mat(a + 'indexer.wq_b', 32, 32); mat(a + 'indexer.wk', 16, 64); mat(a + 'indexer.weights_proj', 2, 64); norm(a + 'indexer.k_norm', 16); t[a + 'indexer.k_norm.bias'] = (0.1 * torch.randn(16)).to(torch.bfloat16)
    if i == 0: mlp(p + 'mlp', 128); continue
    mlp(p + 'mlp.shared_experts', 64); mat(p + 'mlp.gate', 8, 64, 1.5); t[p + 'mlp.gate.e_score_correction_bias'] = 0.2 * torch.randn(8)
    for e in range(8): mlp(f'{p}mlp.experts.{e}', 64)
save_file(t, out / 'model.safetensors', metadata={'format': 'pt'}); config.save_pretrained(out)
model, info = GlmMoeDsaForCausalLM.from_pretrained(out, dtype=torch.float32, attn_implementation='eager', output_loading_info=True)
bad = {k: [str(x) for x in v] for k, v in info.items() if v}
if bad: raise SystemExit(f'the weights did not load cleanly: {bad}')
tokens = [5, 71, 13, 13, 90, 42, 7, 64, 28]
with torch.no_grad(): r = model.eval()(torch.tensor([tokens]), output_hidden_states=True, use_cache=False)
(out / 'model.safetensors.index.json').write_text(json.dumps({'weight_map': {k: 'model.safetensors' for k in t}}))
(out / 'expected.json').write_text(json.dumps({'made_by': f'transformers {transformers.__version__}, torch {torch.__version__}', 'shape': s, 'tokens': tokens,
    'after_layer': [[round(v, 6) for v in h[0, -1].tolist()] for h in r.hidden_states[1:-1]], 'logits': [[round(v, 6) for v in row] for row in r.logits[0].tolist()]}))
print('top', r.logits[0].argmax(-1).tolist(), 'range', r.logits.min().item(), r.logits.max().item(), 'mb', (out / 'model.safetensors').stat().st_size / 1e6)
