"""What usually follows: a small table of the next token after one to five tokens, counted over the answers in an open
collection of chats, for src/ahead.ts to guess with. Runs on GitHub (.github/workflows/ahead-table.yml), never here.

The counts come from allenai/tulu-3-sft-mixture (ODC-BY 1.0). No text goes into the table: hashes, tokens, chances.
The test is on answers the live chamber gave to fifty questions of ours (answers.jsonl), which the counts never saw.

  python3 build.py <answers.jsonl> <out dir> [--tokens 150] [--data allenai/tulu-3-sft-mixture] [--only part-of-a-path]
"""
import argparse, json, sys, time, urllib.request, io
import numpy as np, pyarrow.parquet as pq
from tokenizers import Tokenizer

a = argparse.ArgumentParser(); a.add_argument('answers'); a.add_argument('out'); a.add_argument('--tokens', type=float, default=150); a.add_argument('--data', default='allenai/tulu-3-sft-mixture'); a.add_argument('--only', default=''); a.add_argument('--skip', default='flan,math,sciriff,table_gpt,aya,evol_codealpaca,gsm')
o = a.parse_args(); T0 = time.time(); ORDERS = [1, 2, 3, 4, 5]
def say(*x): print(f'[{time.time() - T0:5.0f}s]', *x, flush=True)
def get(u): return urllib.request.urlopen(urllib.request.Request(u, headers={'user-agent': 'curl'}), timeout=120).read()

tok = Tokenizer.from_str(get('https://huggingface.co/allenai/OLMoE-1B-7B-0125-Instruct/resolve/main/tokenizer.json').decode())
HEAD = tok.encode('<|assistant|>\n').ids; END = tok.token_to_id('|||IP_ADDRESS|||'); say('head', HEAD, 'end', END)
files = [x['path'] for x in json.loads(get(f'https://huggingface.co/api/datasets/{o.data}/tree/main?recursive=true')) if x['path'].endswith('.parquet') and o.only in x['path']]
want = int(o.tokens * 1e6); each = want // len(files); parts, by = [], {}
for f in files:
    t = pq.ParquetFile(io.BytesIO(get(f'https://huggingface.co/datasets/{o.data}/resolve/main/{f}'))); got = 0
    for g in np.random.default_rng(7).permutation(t.num_row_groups):
        rows = t.read_row_group(int(g)).to_pylist(); texts = []
        for r in rows:
            src = str(r.get('source', ''))
            if any(s in src.lower() for s in o.skip.split(',') if s): continue
            for m in r.get('messages') or r.get('conversation') or []:
                if m['role'] == 'assistant' and m.get('content') and len(m['content']) > 40: texts.append(m['content'][:12000]); by[src] = by.get(src, 0) + 1
        for i in range(0, len(texts), 4000):
            for e in tok.encode_batch_fast(texts[i:i + 4000], add_special_tokens=False): parts.append(np.array(HEAD + e.ids + [END], dtype=np.uint16)); got += len(e.ids)
        if got >= each: break
    say(f, got)
rng = np.random.default_rng(1); order = rng.permutation(len(parts)); held = np.concatenate([parts[i] for i in order[:max(200, len(order) // 100)]]); ids = np.concatenate([parts[i] for i in order[max(200, len(order) // 100):]]); docs = len(parts); del parts
say(docs, 'answers', len(ids), 'tokens counted', len(held), 'held out', sorted(by.items(), key=lambda x: -x[1])[:12])

W = 0xffffffff
def hashes(x, n):
    """A 48-bit print of the n tokens ending at each place, the same sum printOf makes in src/ahead.ts."""
    u = np.uint32; a = np.full(len(x) - n + 1, 0x9E3779B1 ^ n, dtype=u); b = np.full(len(x) - n + 1, 0x85EBCA77 ^ n, dtype=u)
    for k in range(n):
        t = x[n - 1 - k:len(x) - k].astype(u); a = (a ^ t) * u(0xCC9E2D51); a ^= a >> u(15); b = (b ^ t) * u(0x1B873593); b ^= b >> u(13)
    b = (b ^ (b >> u(16))) * u(0x85EBCA6B); return (a.astype(np.uint64) & np.uint64(0xffff)) << np.uint64(32) | b.astype(np.uint64)
tab = {}
with np.errstate(over='ignore'):
    for n in ORDERS:
        k = (hashes(ids, n)[:-1] << np.uint64(16)) | ids[n:].astype(np.uint64); k.sort()
        at = np.flatnonzero(np.concatenate(([True], k[1:] != k[:-1]))); c = np.diff(np.append(at, len(k))); k = k[at]; ctx = k >> np.uint64(16)
        st = np.flatnonzero(np.concatenate(([True], ctx[1:] != ctx[:-1]))); total = np.add.reduceat(c, st); best = np.maximum.reduceat(c, st)
        first = np.repeat(best, np.diff(np.append(st, len(c)))) == c; pos = np.flatnonzero(first); _, u = np.unique(ctx[pos], return_index=True); pos = pos[u]
        keep = best >= (1 if n == 1 else 3); tab[n] = dict(ctx=ctx[st][keep], tok=(k[pos] & np.uint64(0xffff)).astype(np.uint16)[keep], best=best[keep], total=total[keep]); say('order', n, 'contexts', len(st), 'kept', int(keep.sum())); del k, c, ctx
    # What a share is worth: how often a guess like it was right on answers the counts never saw.
    for n in ORDERS:
        t = tab[n]; sb = np.minimum(19, (t['best'] / t['total'] * 20).astype(int)); cb = np.minimum(7, np.log2(t['best']).astype(int)); t['bin'] = sb * 8 + cb
        h = hashes(held, n)[:-1]; i = np.minimum(np.searchsorted(t['ctx'], h), len(t['ctx']) - 1); hit = t['ctx'][i] == h; right = t['tok'][i[hit]] == held[n:][hit]; b = t['bin'][i[hit]]
        all_, ok = np.bincount(b, minlength=160), np.bincount(b, weights=right, minlength=160); prior = (np.arange(160) // 8 + .5) / 20 * .8
        t['p'] = ((ok + 8 * prior) / (all_ + 8))[t['bin']]; say('order', n, 'found', round(hit.mean(), 3), 'right', round(right.mean(), 3))
    # An entry earns its place by what it changes against the shorter context, times how often it comes up.
    worth = {}
    for n in ORDERS:
        t = tab[n]; w = t['best'] * t['p']
        worth[n] = w * 4 if n == 1 else w
Q = [json.loads(l) for l in open(o.answers)]; conv = [HEAD + tok.encode(x['a'], add_special_tokens=False).ids + [END] for x in Q]; ask = [tok.encode(x['q'], add_special_tokens=False).ids for x in Q]; say('answers of the live model', len(conv), 'tokens', sum(map(len, conv)))
def one(x, n):
    a, b = 0x9E3779B1 ^ n, 0x85EBCA77 ^ n
    for k in range(n):
        t = x[-1 - k]; a = ((a ^ t) * 0xCC9E2D51) & W; a ^= a >> 15; b = ((b ^ t) * 0x1B873593) & W; b ^= b >> 13
    return (a & 0xffff) << 32 | ((b ^ (b >> 16)) * 0x85EBCA6B) & W
def followed(x, least=3, longest=12):
    end = len(x) - 1; best, at = least - 1, -1
    for i in range(end - 1, least - 2, -1):
        n = 0
        while n < longest and n <= i and x[i - n] == x[end - n]: n += 1
        if n > best: best, at = n, i + 1
        if best >= longest: break
    return (x[at], min(.9, .3 + .08 * best)) if at >= 0 else None
def run(look, thr, most, use=True):
    passes = tried = right = words = 0
    for q, c in zip(ask, conv):
        i = len(HEAD); known = q + c[:i + 1]
        while i < len(c) - 1:
            g, p, x = [], 1.0, list(known)
            while len(g) < most:
                b = followed(x) if use or look is None else None; t = look(x) if look else None; b = max((y for y in (b, t) if y), key=lambda y: y[1], default=None)
                if not b or p * b[1] < thr: break
                p *= b[1]; g.append(b[0]); x.append(b[0])
            n = 0
            while n < len(g) and i + 1 + n < len(c) and g[n] == c[i + 1 + n]: n += 1
            passes += 1; tried += len(g); right += n; step = min(n + 1, len(c) - 1 - i); words += step; known += c[i + 1:i + 1 + step]; i += step
    return words / passes, tried / passes, right / max(1, tried)
def line(name, look, use=True):
    for thr in (.08, .12, .2, .3, .45):
        w, t, r = run(look, thr, 8, use); print(f'{name:>10} {thr:4.2f}  words a pass {w:.3f}  tried {t:.2f}  right {r:.2f}  speed at +5% a guess x{w / (1 + .05 * t):.2f}, +10% x{w / (1 + .1 * t):.2f}', flush=True)
line('repeats', None)
import os; os.makedirs(o.out, exist_ok=True)
allw = np.concatenate([worth[n] for n in ORDERS])
for size in (250_000, 500_000, 1_000_000, 2_000_000, 4_000_000):
    cut = np.partition(allw, max(0, len(allw) - size))[max(0, len(allw) - size)]; d = {}
    sel = {n: worth[n] >= cut for n in ORDERS}
    for n in ORDERS:
        t = tab[n]; s = sel[n]; d.update(zip(t['ctx'][s].tolist(), zip(t['tok'][s].tolist(), t['p'][s].tolist())))
    def look(x):
        best = None
        for n in reversed(ORDERS):
            if len(x) >= n:
                e = d.get(one(x, n))
                if e: return e
        return best
    say('table', size, {n: int(sel[n].sum()) for n in ORDERS}); line(f'{size // 1000}k', look)
    # The file: how many, where each of 65,536 first halves starts, then the second halves, the tokens and the chances.
    key = np.concatenate([tab[n]['ctx'][sel[n]] for n in ORDERS]); at = np.argsort(key, kind='stable'); key = key[at]
    nxt = np.concatenate([tab[n]['tok'][sel[n]] for n in ORDERS])[at]; p = np.clip(np.round(np.concatenate([tab[n]['p'][sel[n]] for n in ORDERS])[at] * 255), 1, 255).astype(np.uint8)
    starts = np.searchsorted(key, np.arange(65537, dtype=np.uint64) << np.uint64(32)).astype(np.uint32)
    with open(f'{o.out}/{size // 1000}k.bin', 'wb') as w:
        for part in (np.array([0x31484151, len(key)], dtype=np.uint32), starts, (key & np.uint64(W)).astype(np.uint32), nxt, p): w.write(part.astype(part.dtype.newbyteorder('<')).tobytes())
say('done')
