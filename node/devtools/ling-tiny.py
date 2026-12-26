# A very small model with Ling-3.0's exact architecture and random weights, and what it answers when it is worked out word by
# word in float64 the way the published code does it (modeling_bailing_moe_v3.py, and naive_recurrent_kda of
# flash-linear-attention, both MIT). test/ling-floor.test.ts holds our floor to these numbers.
#   python3 devtools/ling-tiny.py test/fixtures/ling-tiny      (numpy only)
import json, pathlib, struct, sys
import numpy as np

out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True); rng = np.random.default_rng(30)
H, HEADS, D, QR, KR, NOPE, ROPE, V, INTER, WIDE, E, CALLED, LAYERS, VOCAB = 64, 4, 16, 16, 32, 16, 8, 16, 64, 128, 16, 4, 8, 160
THETA, EPS, SCALE, LOW, OF, TAKE = 6e6, 1e-6, 2.5, -5.0, 4, 2
shape = dict(hidden=H, heads=HEADS, qRank=QR, kvRank=KR, nope=NOPE, rope=ROPE, value=V, theta=THETA, eps=EPS, wide=WIDE, inter=INTER, experts=E, called=CALLED,
             scale=SCALE, layers=LAYERS, dense=1, vocab=VOCAB, window=512, delta=dict(every=4, head=D, conv=4, low=LOW), groups=dict(of=OF, take=TAKE))

t, raw = {}, {}
def put(name, v, f32=False):
    v = np.asarray(v, dtype=np.float32)
    if f32: raw[name] = ('F32', v.shape, v.tobytes())
    else:
        top = (v.reshape(-1).view(np.uint32) >> 16).astype(np.uint16)
        raw[name] = ('BF16', v.shape, top.tobytes()); v = (top.astype(np.uint32) << 16).view(np.float32).reshape(v.shape)
    t[name] = v.astype(np.float64)
def mat(name, rows, cols, gain=1.0): put(name + '.weight', rng.standard_normal((rows, cols)) * gain / cols ** 0.5)
def norm(name, n): put(name + '.weight', 1 + 0.3 * rng.standard_normal(n))
def mlp(name, inter): mat(name + '.gate_proj', inter, H, 1.5); mat(name + '.up_proj', inter, H, 1.5); mat(name + '.down_proj', H, inter, 1.5)

mat('model.word_embeddings', VOCAB, H, 8); mat('lm_head', VOCAB, H, 2); norm('model.norm', H)
for i in range(LAYERS):
    p = f'model.layers.{i}.'; a = p + 'attention.'
    norm(p + 'input_layernorm', H); norm(p + 'post_attention_layernorm', H)
    if i % 4 == 3:
        mat(a + 'q_a_proj', QR, H); norm(a + 'q_a_layernorm', QR); mat(a + 'q_b_proj', HEADS * (NOPE + ROPE), QR, 2)
        mat(a + 'kv_a_proj_with_mqa', KR + ROPE, H); norm(a + 'kv_a_layernorm', KR); mat(a + 'kv_b_proj', HEADS * (NOPE + V), KR, 2)
        mat(a + 'g_proj', HEADS, H, 2); mat(a + 'dense', H, HEADS * V, 2)
    else:
        for m in 'qkvfg': mat(a + m + '_proj', HEADS * D, H, 1.5)
        for m in 'qkv': put(a + m + '_conv1d.weight', rng.standard_normal((HEADS * D, 1, 4)) * 0.6)
        mat(a + 'b_proj', HEADS, H, 2); mat(a + 'o_proj', H, HEADS * D, 2); norm(a + 'o_norm', D)
        put(a + 'A_log', np.log(rng.uniform(1, 4, HEADS)), True); put(a + 'dt_bias', rng.standard_normal(HEADS * D) - 1, True)
    if i == 0: mlp(p + 'mlp', WIDE); continue
    mlp(p + 'mlp.shared_experts', INTER); mat(p + 'mlp.gate', E, H, 1.5); put(p + 'mlp.gate.expert_bias', 0.2 * rng.standard_normal(E), True)
    for e in range(E): mlp(f'{p}mlp.experts.{e}', INTER)

w = lambda n: t[n + '.weight']
sigmoid = lambda x: 1 / (1 + np.exp(-x)); silu = lambda x: x * sigmoid(x)
rms = lambda x, g: g * x / np.sqrt((x ** 2).mean(-1, keepdims=True) + EPS)
run_mlp = lambda n, x: (silu(x @ w(n + '.gate_proj').T) * (x @ w(n + '.up_proj').T)) @ w(n + '.down_proj').T

def rotate(x, T):  # x: [T, heads, ROPE], pairs of neighbours turned, firsts then seconds
    angle = np.outer(np.arange(T), 1 / THETA ** (np.arange(0, ROPE, 2) / ROPE)); emb = np.concatenate([angle, angle], -1)[:, None]
    x = np.concatenate([x[..., 0::2], x[..., 1::2]], -1); half = np.concatenate([-x[..., ROPE // 2:], x[..., :ROPE // 2]], -1)
    return x * np.cos(emb) + half * np.sin(emb)

def latent(a, x):
    T = len(x)
    q = (rms(x @ w(a + 'q_a_proj').T, w(a + 'q_a_layernorm')) @ w(a + 'q_b_proj').T).reshape(T, HEADS, NOPE + ROPE)
    kv = x @ w(a + 'kv_a_proj_with_mqa').T
    both = (rms(kv[:, :KR], w(a + 'kv_a_layernorm')) @ w(a + 'kv_b_proj').T).reshape(T, HEADS, NOPE + V)
    q = np.concatenate([q[..., :NOPE], rotate(q[..., NOPE:], T)], -1)
    k = np.concatenate([both[..., :NOPE], np.broadcast_to(rotate(kv[:, None, KR:], T), (T, HEADS, ROPE))], -1); v = both[..., NOPE:]
    s = np.einsum('thd,shd->hts', q, k) / (NOPE + ROPE) ** 0.5
    s = np.where(np.tril(np.ones((T, T), bool)), s, -np.inf); s = np.exp(s - s.max(-1, keepdims=True)); s /= s.sum(-1, keepdims=True)
    o = np.einsum('hts,shd->thd', s, v) * sigmoid(x @ w(a + 'g_proj').T)[:, :, None]
    return o.reshape(T, -1) @ w(a + 'dense').T

def delta(a, x):
    T = len(x)
    def mixed(m):  # a causal convolution of each channel with itself, then silu
        y = np.concatenate([np.zeros((3, HEADS * D)), x @ w(a + m + '_proj').T]); c = w(a + m + '_conv1d')[:, 0]
        return silu(sum(c[:, j] * y[j:j + T] for j in range(4))).reshape(T, HEADS, D)
    q, k, v = map(mixed, 'qkv')
    q, k = (z / np.sqrt((z ** 2).sum(-1, keepdims=True) + 1e-6) for z in (q, k)); q = q * D ** -0.5
    g = LOW * sigmoid(np.exp(t[a + 'A_log'])[:, None] * ((x @ w(a + 'f_proj').T) + t[a + 'dt_bias']).reshape(T, HEADS, D)); beta = sigmoid(x @ w(a + 'b_proj').T)
    S, o = np.zeros((HEADS, D, D)), np.zeros((T, HEADS, D))
    for i in range(T):
        S = S * np.exp(g[i])[..., None]
        S = S + np.einsum('hk,hv->hkv', beta[i][:, None] * k[i], v[i] - (k[i][..., None] * S).sum(-2))
        o[i] = np.einsum('hk,hkv->hv', q[i], S)
    o = rms(o, w(a + 'o_norm')) * sigmoid(x @ w(a + 'g_proj').T).reshape(T, HEADS, D)
    return o.reshape(T, -1) @ w(a + 'o_proj').T

def experts(p, x):
    score = sigmoid(x @ w(p + 'gate').T); want = score + t[p + 'gate.expert_bias']; y = run_mlp(p + 'shared_experts', x); picked = []
    for i in range(len(x)):
        groups = np.sort(want[i].reshape(OF, -1))[:, -2:].sum(-1); own = np.repeat(np.isin(np.arange(OF), np.argsort(-groups)[:TAKE]), E // OF)
        top = np.argsort(-np.where(own, want[i], -np.inf))[:CALLED]; share = score[i][top] / (score[i][top].sum() + 1e-20) * SCALE
        for e, s in zip(top, share): y[i] = y[i] + s * run_mlp(f'{p}experts.{e}', x[i:i + 1])[0]
        picked.append(sorted(int(e) for e in top))
    return y, picked

tokens = [5, 71, 13, 13, 90, 142, 7, 64, 28, 101, 3, 88]; x = w('model.word_embeddings')[tokens]; after, called = [], []
for i in range(LAYERS):
    p = f'model.layers.{i}.'; h = rms(x, w(p + 'input_layernorm')); x = x + (latent if i % 4 == 3 else delta)(p + 'attention.', h)
    h = rms(x, w(p + 'post_attention_layernorm'))
    if i == 0: x = x + run_mlp(p + 'mlp', h)
    else: y, picks = experts(p + 'mlp.', h); x = x + y; called.append(picks)
    after.append([round(float(v), 7) for v in x[-1]])
logits = rms(x, w('model.norm')) @ w('lm_head').T

head, at = {}, 0
for n, (kind, dims, b) in raw.items(): head[n] = dict(dtype=kind, shape=list(dims), data_offsets=[at, at + len(b)]); at += len(b)
text = json.dumps(head).encode()
(out / 'model.safetensors').write_bytes(struct.pack('<Q', len(text)) + text + b''.join(b for _, _, b in raw.values()))
(out / 'model.safetensors.index.json').write_text(json.dumps({'weight_map': {k: 'model.safetensors' for k in raw}}))
(out / 'expected.json').write_text(json.dumps(dict(made_by='devtools/ling-tiny.py', shape=shape, tokens=tokens, called=called, after_layer=after, logits=[[round(float(v), 6) for v in row] for row in logits])))
print('top', logits.argmax(-1).tolist(), 'range', logits.min().round(2), logits.max().round(2), 'kb', at // 1000)
