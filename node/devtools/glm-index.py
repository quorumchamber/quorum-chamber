# What a very small GLM-5.2, or GLM-5.4, answers when its index has something to leave out, worked out in numpy line by line after the
# published implementation (transformers, models/glm_moe_dsa/modeling_glm_moe_dsa.py, and models/glm_loop of PR 52355). First the same lines have to give the
# numbers the published code itself gave for these weights with nothing left out (devtools/glm-tiny.py, glm-loop-tiny.py). What the index adds
# to them has not been through the published code yet: that needs torch.
#   python devtools/glm-index.py glm-tiny > test/fixtures/glm-tiny/far.json      (numpy; glm-loop-tiny likewise)
import json, pathlib, struct, sys
import numpy as np
at = pathlib.Path(__file__).parent.parent / 'test/fixtures' / sys.argv[1]
want = json.loads((at / 'expected.json').read_text()); s = want['shape']; raw = (at / 'model.safetensors').read_bytes(); loop = s.get('loop'); P = 'model.language_model.' if loop else 'model.'; INNER = s.get('innerEps', 1e-6)
n = struct.unpack('<Q', raw[:8])[0]; head = json.loads(raw[8:8 + n])
def w(name):
    e = head[name]; a, b = e['data_offsets']; b = raw[8 + n + a:8 + n + b]
    v = np.frombuffer(b, '<u2').astype('<u4') << 16 if e['dtype'] == 'BF16' else np.frombuffer(b, '<u4')
    return v.view('<f4').astype(np.float64).reshape(e['shape'])
heads, nope, rope, value, kv = s['heads'], s['nope'], s['rope'], s['value'], s['kvRank']
I_HEADS, I_HEAD = 2, 16
rms = lambda x, g, eps: x / np.sqrt((x ** 2).mean(-1, keepdims=True) + eps) * g
silu = lambda x: x / (1 + np.exp(-x))
mlp = lambda x, p: (silu(x @ w(p + '.gate_proj.weight').T) * (x @ w(p + '.up_proj.weight').T)) @ w(p + '.down_proj.weight').T
def turn(x, cos, sin):  # pairs of neighbours, then all firsts and all seconds
    a, b = x[..., 0::2], x[..., 1::2]
    return np.concatenate([a * cos - b * sin, b * cos + a * sin], -1)
GATE_EPS = float(np.finfo(np.float32).eps)  # what torch adds under this root when told nothing
def model(tokens, keep):
    T = len(tokens); x = w(P + 'embed_tokens.weight')[tokens]; picks = None; chosen = []; after = []
    angle = np.arange(T)[:, None] / s['theta'] ** (np.arange(0, rope, 2) / rope); cos, sin = np.cos(angle), np.sin(angle)
    causal = np.tril(np.ones((T, T), bool))
    def layer(l, x, picks, prefix=None):  # `prefix`: the keys and values this layer kept on the first lap
        p = f'{P}layers.{l}.'; a = p + 'self_attn.'; h = rms(x, w(p + 'input_layernorm.weight'), s['eps'])
        q_resid = rms(h @ w(a + 'q_a_proj.weight').T, w(a + 'q_a_layernorm.weight'), INNER)
        q = (q_resid @ w(a + 'q_b_proj.weight').T).reshape(T, heads, nope + rope)
        c = h @ w(a + 'kv_a_proj_with_mqa.weight').T; latent = rms(c[:, :kv], w(a + 'kv_a_layernorm.weight'), INNER)
        kb = (latent @ w(a + 'kv_b_proj.weight').T).reshape(T, heads, nope + value)
        qs = np.concatenate([q[..., :nope], turn(q[..., nope:], cos[:, None], sin[:, None])], -1)
        ks = np.concatenate([kb[..., :nope], np.repeat(turn(c[:, kv:], cos, sin)[:, None], heads, 1)], -1); vs = kb[..., nope:]; mine = (ks, vs)
        if prefix is None and a + 'indexer.wk.weight' in head:
            i = a + 'indexer.'; iq = (q_resid @ w(i + 'wq_b.weight').T).reshape(T, I_HEADS, I_HEAD); ik = h @ w(i + 'wk.weight').T
            ik = (ik - ik.mean(-1, keepdims=True)) / np.sqrt(ik.var(-1, keepdims=True) + 1e-6) * w(i + 'k_norm.weight') + w(i + 'k_norm.bias')
            iq = np.concatenate([turn(iq[..., :rope], cos[:, None], sin[:, None]), iq[..., rope:]], -1); ik = np.concatenate([turn(ik[:, :rope], cos, sin), ik[:, rope:]], -1)
            scores = np.maximum(np.einsum('qhd,kd->qhk', iq, ik) * I_HEAD ** -0.5, 0)  # both sides of this product go through one Hadamard turn there, which changes nothing in it
            scores = np.einsum('qh,qhk->qk', h @ w(i + 'weights_proj.weight').T * I_HEADS ** -0.5, scores)
            picks = np.zeros((T, T), bool)
            for t in range(T): picks[t, np.argsort(-scores[t, :t + 1], kind='stable')[:keep]] = True
            chosen.append([np.flatnonzero(r).tolist() for r in picks])
        seen = picks & causal
        if prefix is not None:  # one softmax over the first lap's words and the last few of this one's
            ks, vs = np.concatenate([prefix[0], ks]), np.concatenate([prefix[1], vs]); seen = np.concatenate([seen, causal & ~np.tril(np.ones((T, T), bool), -loop['window'])], -1)
        score = np.einsum('qhd,khd->hqk', qs, ks) / np.sqrt(nope + rope); score = np.where(seen, score, -np.inf)
        e = np.exp(score - score.max(-1, keepdims=True)); y = np.einsum('hqk,khd->qhd', e / e.sum(-1, keepdims=True), vs).reshape(T, -1)
        x = x + y @ w(a + 'o_proj.weight').T; h = rms(x, w(p + 'post_attention_layernorm.weight'), s['eps'])
        if l < s['dense']: x = x + mlp(h, p + 'mlp')
        else:
            g = 1 / (1 + np.exp(-(h @ w(p + 'mlp.gate.weight').T))); out = mlp(h, p + 'mlp.shared_experts')
            for t in range(T):
                top = np.argsort(-(g[t] + w(p + 'mlp.gate.e_score_correction_bias')), kind='stable')[:s['called']]
                for e in top: out[t] += g[t, e] / g[t, top].sum() * s['scale'] * mlp(h[t], f'{p}mlp.experts.{e}')
            x = x + out
        after.append(x)
        return x, picks, mine
    before, end = (loop['before'], loop['before'] + loop['layers']) if loop else (s['layers'],) * 2
    for l in range(before): x, picks, _ = layer(l, x, picks)
    first = []
    for lap in range(loop['laps'] if loop else 0):
        came = x; gate = f'loop_region_gate_1_{lap}.'; beta = 1 / (1 + np.exp(-(came / np.sqrt((came ** 2).mean(-1, keepdims=True) + GATE_EPS) @ w(gate + 'weight').T + w(gate + 'bias'))))
        for k, l in enumerate(range(before, end)):
            x, looked, mine = layer(l, x, picks if lap == 0 else first[k][0], None if lap == 0 else first[k][1])
            if lap == 0: picks = looked; first.append((looked, mine))
        x = came + beta * (x - came)
    for l in range(end, s['layers']): x, picks, _ = layer(l, x, picks)
    return rms(x, w(P + 'norm.weight'), s['eps']) @ w('lm_head.weight').T, chosen, after
got, _, after = model(want['tokens'], 2048)
off = max(np.abs(got - np.array(want['logits'])).max(), max(np.abs(a[-1] - np.array(b['last'] if loop else b)).max() for a, b in zip(after, want['after' if loop else 'after_layer'])))
if off > 5e-4: raise SystemExit(f'these lines are not the published code: {off} off')
tokens = [(i * i * 7 + i * 31 + 5) % 96 for i in range(60)]; keep = 12
logits, chosen, _ = model(tokens, keep); whole = model(tokens, 2048)[0]
print(json.dumps({'made_by': f'numpy {np.__version__}, after transformers {'glm_loop' if loop else 'glm_moe_dsa'}; {off:.1e} from its own answers with nothing left out', 'index': dict(heads=I_HEADS, head=I_HEAD, keep=keep, first=0, every=2),
    'tokens': tokens, 'picked': chosen, 'logits': [[round(v, 6) for v in r] for r in logits.tolist()], 'without': round(float(np.abs(whole - logits).max()), 3)}))
