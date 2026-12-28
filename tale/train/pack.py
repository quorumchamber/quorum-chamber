"""Turns a trained model (train.c, DUMP=...) into tale.bin, laid out the way src/lib.rs reads it. No libraries.
python3 -I pack.py <dump> <sizes log> <vocab.txt> <out> [temperature]"""
import math, struct, sys
V, D, H, X, L = 2048, 80, 224, 8, 3
dump, log, vocab, out = sys.argv[1:5]
temp = float(sys.argv[5]) if len(sys.argv) > 5 else 0.7
raw = open(dump, 'rb').read(); at = 0
def rows(n, cols):
    global at
    r = []
    for _ in range(n):
        s, = struct.unpack_from('<f', raw, at); w = struct.unpack_from('<%db' % cols, raw, at + 4); at += 4 + cols
        r.append((s, w))
    return r
E = rows(V, D)
layers = []
for _ in range(L):
    y = {k: rows(n, D) for k, n in (('q', D), ('k', D), ('v', D), ('o', D), ('r', X))}
    y['a'], y['b'] = [], []
    for _ in range(X): y['a'].append(rows(H, D)); y['b'].append(rows(D, H))
    layers.append(y)
S, = struct.unpack_from('<f', raw, at); at += 4
bias = struct.unpack_from('<%df' % (L * X), raw, at); at += 4 * L * X
assert at == len(raw), (at, len(raw))
size = {int(l.split()[1]): list(map(float, l.split()[2:12])) for l in open(log) if l.startswith('SIZES')}

def nibbles(rs):
    b = bytearray()
    for _, w in rs:
        for i in range(0, len(w), 2): b.append((7 - w[i]) | (7 - w[i + 1]) << 4)
    return bytes(b)
def scales(groups, inn, per):
    """The row scales as u16, and the shift that makes the product come out in steps of 1/per."""
    top = max(s for g in groups for s, _ in g)
    down = math.floor(math.log2(65535 / (top * inn * per)))
    u = [round(s * inn * per * 2 ** down) for g in groups for s, _ in g]
    assert 1 <= down < 40 and max(u) < 65536, (down, max(u))
    return struct.pack('<%dH' % len(u), *u), down

ONE, XS = 1 / 128, 4096
eu = max(s for s, _ in E) / 65535
o = nibbles(E) + struct.pack('<%dH' % V, *[round(s / eu) for s, _ in E])
sd = 24; o += struct.pack('<2q', round(eu * 8 * XS * 2 ** sd), sd)
f = eu * S / 128 / temp * 32; cd = 12 - math.ceil(math.log2(f)); o += struct.pack('<2q', round(f * 2 ** cd), cd)
for l, y in enumerate(layers):
    qr, qm, kr, km, vr, vm, zr, zm, ar, am = size[l]
    qu, ku, vu, au = [min(m, r * 5) / 127 for r, m in ((qr, qm), (kr, km), (vr, vm))] + [min(am, ar * 5) / 255]
    print('layer', l, 'steps', ['%.4f' % u for u in (qu, ku, vu, au)])
    for k in 'qkvor': o += nibbles(y[k])
    for g in y['a']: o += nibbles(g)
    for g in y['b']: o += nibbles(g)
    parts = [scales([y['q']], ONE, 1 / qu), scales([y['k']], ONE, 1 / ku), scales([y['v']], ONE, 1 / vu), scales([y['o']], vu / 2, XS),
             scales([y['r']], ONE, 32), scales(y['a'], ONE, 1 / au), scales(y['b'], au, XS)]
    for b, _ in parts: o += b
    downs = [d for _, d in parts]; print('   shifts', downs)
    o += struct.pack('<7q', *downs) + struct.pack('<q', round(qu * ku / math.sqrt(D / 4) * 128 * 65536))
    o += struct.pack('<%dq' % X, *[round(b * 1024) for b in bias[l * X:(l + 1) * X]])
o += struct.pack('<256H', *[round(65535 * math.exp(-i / 32)) for i in range(256)])
o += struct.pack('<256H', *[round(127 * math.exp(-i / 32)) for i in range(256)])
o += struct.pack('<512H', *[round(1024 / (1 + math.exp(-i / 32))) for i in range(-256, 256)])
v = open(vocab, 'rb').read(); words = []; i = 0
while i < len(v): words.append(v[i + 1:i + 1 + v[i]]); i += 1 + v[i]
assert len(words) == V
starts = [0]
for w in words: starts.append(starts[-1] + len(w))
letters = b''.join(words); room = 16384 - 2 * (V + 1); assert len(letters) <= room, (len(letters), room)
o += struct.pack('<%dH' % (V + 1), *starts) + letters.ljust(room, b'\0')
open(out, 'wb').write(o); print(len(o), 'bytes')
