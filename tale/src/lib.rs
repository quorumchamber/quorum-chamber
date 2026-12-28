//! A whole writer inside a Solana program: a tiny mixture of experts that carries on a fairy tale, one word a transaction.
//!
//! It is built the way GLM-5.2 is, 19,200 times smaller: three layers, eight experts in each, and a router that wakes two of
//! them for a word. The weights are four bits each and lie in the program itself, so nothing is asked of any other machine.
//! Every sum is in whole numbers, which is why the same seed writes the same tale here, on a chain and in a browser.
//!
//! The account a tale is written in keeps its text, and what the last 64 tokens left behind for the next ones to look at.
#![cfg_attr(target_os = "solana", no_std)]
#![cfg_attr(target_os = "solana", feature(asm_experimental_arch))]

pub const V: usize = 2048;
pub const D: usize = 80;
pub const H: usize = 224;
pub const X: usize = 8;
pub const L: usize = 3;
pub const T: usize = 64;
pub const HEADS: usize = 4;
const DH: usize = D / HEADS;
/// Three numbers of 21 bits in a word, so one multiply does three of them.
const PACK: usize = DH.div_ceil(3);
/// What a layer keeps of one token: its keys and its values, by head.
pub const KEPT: usize = HEADS * PACK;
pub const KV: usize = 2 * L * T * KEPT;

const DW: usize = D / 16;
const HW: usize = H / 16;

/// Rows of weights as they lie in the program: half a byte each, held as 7 - w so that none is below nought, then a scale a row.
#[repr(C)]
struct Rows<const N: usize, const W: usize>([[u64; W]; N]);
#[repr(C)]
struct Layer {
    q: Rows<D, DW>,
    k: Rows<D, DW>,
    v: Rows<D, DW>,
    o: Rows<D, DW>,
    r: Rows<X, DW>,
    a: [Rows<H, DW>; X],
    b: [Rows<D, HW>; X],
    qs: [u16; D],
    ks: [u16; D],
    vs: [u16; D],
    os: [u16; D],
    rs: [u16; X],
    as_: [[u16; H]; X],
    bs: [[u16; D]; X],
    /// How far each product is shifted back: q, k, v, o, r, a, b, and the factor that turns a dot product into 1/128 nat.
    down: [i64; 7],
    nat: i64,
    /// What evens out how often each expert is picked, in the units of the router's answer.
    lean: [i64; X],
}
#[repr(C)]
struct Model {
    e: Rows<V, DW>,
    es: [u16; V],
    /// A token's own numbers times this, shifted by the next, are where it starts.
    start: i64,
    start_down: i64,
    /// Turns the gap between two scores into 1/32 nat at the temperature the tales are written at.
    cool: i64,
    cool_down: i64,
    l: [Layer; L],
    /// 65,535 · e^(-i/32), and the same against 127.
    fine: [u16; 256],
    rough: [u16; 256],
    /// 1,024 / (1 + e^(-i/32)) for i from -256 to 255.
    gate: [u16; 512],
    /// Where each token's letters start, and the letters.
    at: [u16; V + 1],
    letters: [u8; 16_384 - 2 * (V + 1)],
}
#[repr(C, align(8))]
struct Held([u8; core::mem::size_of::<Model>()]);
static MODEL: Held = Held(*include_bytes!("../tale.bin"));
fn model() -> &'static Model {
    unsafe { &*(MODEL.0.as_ptr() as *const Model) }
}

/// A token's letters.
pub fn letters(t: usize) -> &'static [u8] {
    let m = model();
    unsafe { core::slice::from_raw_parts(m.letters.as_ptr().add(*m.at.get_unchecked(t) as usize), (m.at[t + 1] - m.at[t]) as usize) }
}

/// What one step of a score is worth in nats, for whoever measures how well it guesses. It leaves the temperature out again.
#[cfg(not(target_os = "solana"))]
pub fn nats() -> f64 {
    model().cool as f64 / (1u64 << model().cool_down) as f64 / 32.0 * TEMPERATURE
}
/// The temperature pack.py was given.
pub const TEMPERATURE: f64 = 0.7;

/// One rms of a normed vector is this many steps.
const ONE: i64 = 128;
/// A place in the running sum counts in 1/4,096.
const FOLD: usize = HW * 6 + 1;

/// Everything a word needs while it is worked out. It fits the 32 KB a program gets.
#[repr(C)]
pub struct Work {
    x: [i64; D],
    n: [i64; D],
    fold: [i64; FOLD],
    out: [i64; H],
    q: [i64; D],
    z: [i64; D],
    sum: [i64; D],
    p: [i64; T],
    pub scores: [i64; V],
    /// Which experts woke, two a layer.
    pub woke: [u8; 2 * L],
}

#[cfg(target_os = "solana")]
core::arch::global_asm!(include_str!(concat!(env!("OUT_DIR"), "/rows.s")));
#[cfg(target_os = "solana")]
extern "C" {
    fn rows5(x: *const i64, w: *const u64, s: *const u16, out: *mut i64, end: *const u16);
    fn rows14(x: *const i64, w: *const u64, s: *const u16, out: *mut i64, end: *const u16);
}

/// Each row against the folded inputs, times its scale.
unsafe fn rows<const N: usize, const W: usize>(x: *const i64, w: &Rows<N, W>, s: *const u16, out: *mut i64) {
    #[cfg(target_os = "solana")]
    if W == DW {
        rows5(x, w.0.as_ptr() as *const u64, s, out, s.add(N));
    } else {
        rows14(x, w.0.as_ptr() as *const u64, s, out, s.add(N));
    }
    #[cfg(not(target_os = "solana"))]
    for r in 0..N {
        let mut acc = *x.add(W * 6);
        for (i, &word) in w.0[r].iter().enumerate() {
            for g in 0..5 {
                acc = acc.wrapping_add((((word >> (4 * g)) & 0x0000_0F00_00F0_000F) as i64).wrapping_mul(*x.add(i * 6 + g)));
            }
            acc = acc.wrapping_add(((word >> 60) as i64).wrapping_mul(*x.add(i * 6 + 5)));
        }
        *out.add(r) = ((acc << 4) >> 44) * *s.add(r) as i64;
    }
}

/// Folds inputs so that one multiply does three products and adds them, a·x + b·y + c·z at bit 40 of (a + b·2^20 + c·2^40)
/// (z + y·2^20 + x·2^40). What is left over under bit 40 stays under 2^39 either way for inputs as small as ours.
#[inline(never)]
unsafe fn fold(x: *const i64, out: *mut i64, words: usize) {
    let mut sum = 0i64;
    let (mut x, mut to) = (x, out);
    for _ in 0..words {
        for g in 0..5 {
            let (p, q, r) = (*x.add(g), *x.add(g + 5), *x.add(g + 10));
            sum += p + q + r;
            *to.add(g) = -((p << 40) + (q << 20) + r);
        }
        let last = *x.add(15);
        sum += last;
        *to.add(5) = -(last << 40);
        x = x.add(16);
        to = to.add(6);
    }
    *to = ((7 * sum) << 40) + (1 << 39);
}

/// The whole root of a number, from above.
fn root(n: u64) -> u64 {
    if n < 2 {
        return n;
    }
    let (mut r, mut m) = (1u64, n);
    while m > 0 {
        m >>= 2;
        r <<= 1;
    }
    loop {
        let next = (r + n / r) >> 1;
        if next >= r {
            return r;
        }
        r = next;
    }
}

/// Brings a vector to length one a number, in steps of 1/128, and folds it.
#[inline(never)]
unsafe fn norm(x: *const i64, n: *mut i64, folded: *mut i64) {
    let mut s = 0u64;
    for i in 0..D {
        let v = *x.add(i);
        s += (v * v) as u64;
    }
    let r = root(s / D as u64) as i64 + 1;
    let by = (ONE << 24) / r;
    for i in 0..D {
        *n.add(i) = (*x.add(i) * by + (1 << 23)) >> 24;
    }
    fold(n, folded, DW);
}

#[inline(always)]
fn held(v: i64, most: i64) -> i64 {
    if v > most {
        most
    } else if v < -most {
        -most
    } else {
        v
    }
}

/// Twenty numbers up to 127 either way, three to a word; turned round, so that a product has their sum in one place.
#[inline(always)]
unsafe fn pack(x: *const i64, turned: bool, down: i64, out: *mut i64) {
    let half = 1i64 << (down - 1);
    let at = |i: usize| if i < DH { held((*x.add(i) + half) >> down, 127) } else { 0 };
    for w in 0..PACK {
        let (a, b, c) = (at(w * 3), at(w * 3 + 1), at(w * 3 + 2));
        *out.add(w) = if turned { c + (b << 21) + (a << 42) } else { a + (b << 21) + (c << 42) };
    }
}

/// How each head's look back falls off with distance, in 1/128 nat a token.
const FADE: [i64; HEADS] = [64, 16, 4, 1];

/// One head looks back over the `seen` tokens kept, the newest in place `now`, and brings back a mix of their values.
#[inline(never)]
unsafe fn look(m: &Model, nat: i64, fade: i64, q: *const i64, keys: *const i64, values: *const i64, p: *mut i64, now: usize, seen: usize, z: *mut i64) {
    let (q0, q1, q2, q3, q4, q5, q6) = (*q, *q.add(1), *q.add(2), *q.add(3), *q.add(4), *q.add(5), *q.add(6));
    let mut top = i64::MIN;
    for t in 0..seen {
        let k = keys.add(t * PACK);
        let dot = (1i64 << 41)
            .wrapping_add(q0.wrapping_mul(*k))
            .wrapping_add(q1.wrapping_mul(*k.add(1)))
            .wrapping_add(q2.wrapping_mul(*k.add(2)))
            .wrapping_add(q3.wrapping_mul(*k.add(3)))
            .wrapping_add(q4.wrapping_mul(*k.add(4)))
            .wrapping_add(q5.wrapping_mul(*k.add(5)))
            .wrapping_add(q6.wrapping_mul(*k.add(6)));
        // The top bit has already caught something of the next place up.
        let dot = (dot << 1) >> 43;
        let far = if t <= now { now - t } else { now + T - t } as i64;
        let s = ((dot * nat) >> 16) - fade * far;
        *p.add(t) = s;
        if s > top {
            top = s;
        }
    }
    let mut all = 0i64;
    for t in 0..seen {
        let gap = (top - *p.add(t)) >> 2;
        let w = if gap < 256 { *m.rough.get_unchecked(gap as usize) as i64 } else { 0 };
        *p.add(t) = w;
        all += w;
    }
    let share = (1i64 << 24) / all;
    for w in 0..PACK {
        let mut acc = 0i64;
        let v = values.add(w);
        let mut t = 0;
        while t < seen {
            let by = *p.add(t);
            if by != 0 {
                acc = acc.wrapping_add(by.wrapping_mul(*v.add(t * PACK)));
            }
            t += 1;
        }
        // Three signed sums share the word; the lower ones borrow from the ones above them.
        let a = (acc << 43) >> 43;
        let b = ((acc - a) << 22) >> 43;
        let c = (acc - a - (b << 21)) >> 42;
        for (i, s) in [a, b, c].into_iter().enumerate() {
            if w * 3 + i < DH {
                *z.add(w * 3 + i) = (s * share + (1 << 22)) >> 23;
            }
        }
    }
}

/// Runs one token through the model. `kv` is what earlier tokens left; `at` is how many there were. With `speak`, scores for
/// every token that could come next are left in the work.
pub unsafe fn think(w: &mut Work, kv: *mut i64, at: usize, token: usize, speak: bool) {
    let m = model();
    let (now, seen) = (at % T, if at < T { at + 1 } else { T });
    let row = &m.e.0[token % V];
    let by = m.es[token % V] as i64 * m.start;
    for i in 0..D {
        let e = 7 - ((row[i / 16] >> (4 * (i % 16))) & 15) as i64;
        w.x[i] = (e * by) >> m.start_down;
    }
    for l in 0..L {
        let y = &m.l[l];
        norm(w.x.as_ptr(), w.n.as_mut_ptr(), w.fold.as_mut_ptr());
        let (keys, values) = (kv.add(2 * l * T * KEPT), kv.add((2 * l + 1) * T * KEPT));
        rows(w.fold.as_ptr(), &y.q, y.qs.as_ptr(), w.q.as_mut_ptr());
        rows(w.fold.as_ptr(), &y.k, y.ks.as_ptr(), w.out.as_mut_ptr());
        for h in 0..HEADS {
            pack(w.out.as_ptr().add(h * DH), true, y.down[1], keys.add((h * T + now) * PACK));
        }
        rows(w.fold.as_ptr(), &y.v, y.vs.as_ptr(), w.out.as_mut_ptr());
        for h in 0..HEADS {
            pack(w.out.as_ptr().add(h * DH), false, y.down[2], values.add((h * T + now) * PACK));
        }
        for h in 0..HEADS {
            let mut q = [0i64; PACK];
            pack(w.q.as_ptr().add(h * DH), false, y.down[0], q.as_mut_ptr());
            look(m, y.nat, FADE[h], q.as_ptr(), keys.add(h * T * PACK), values.add(h * T * PACK), w.p.as_mut_ptr(), now, seen, w.z.as_mut_ptr().add(h * DH));
        }
        fold(w.z.as_ptr(), w.fold.as_mut_ptr(), DW);
        rows(w.fold.as_ptr(), &y.o, y.os.as_ptr(), w.out.as_mut_ptr());
        let (down, half) = (y.down[3], 1i64 << (y.down[3] - 1));
        for i in 0..D {
            w.x[i] += (w.out[i] + half) >> down;
        }

        norm(w.x.as_ptr(), w.n.as_mut_ptr(), w.fold.as_mut_ptr());
        rows(w.fold.as_ptr(), &y.r, y.rs.as_ptr(), w.out.as_mut_ptr());
        let mut g = [0i64; X];
        let (mut a, mut b) = (usize::MAX, usize::MAX);
        for e in 0..X {
            g[e] = m.gate[(held(w.out[e] >> y.down[4], 255) + 256) as usize] as i64;
            let s = |i: usize| g[i] + y.lean[i];
            if a == usize::MAX || s(e) > s(a) {
                b = a;
                a = e;
            } else if b == usize::MAX || s(e) > s(b) {
                b = e;
            }
        }
        w.woke[2 * l] = a as u8;
        w.woke[2 * l + 1] = b as u8;
        let all = g[a] + g[b] + 1;
        // The two read the same folded numbers, so what they make is put aside until both are done.
        let mut read = [0i64; DW * 6 + 1];
        read.copy_from_slice(&w.fold[..DW * 6 + 1]);
        w.sum = [0; D];
        for e in [a, b] {
            rows(read.as_ptr(), &y.a[e], y.as_[e].as_ptr(), w.out.as_mut_ptr());
            let (down, half) = (y.down[5], 1i64 << (y.down[5] - 1));
            for v in w.out.iter_mut() {
                let s = (*v + half) >> down;
                *v = if s < 0 { 0 } else if s > 255 { 255 } else { s };
            }
            fold(w.out.as_ptr(), w.fold.as_mut_ptr(), HW);
            rows(w.fold.as_ptr(), &y.b[e], y.bs[e].as_ptr(), w.out.as_mut_ptr());
            let share = (g[e] << 10) / all;
            for i in 0..D {
                w.sum[i] += (w.out[i] >> 8) * share;
            }
        }
        let (down, half) = (y.down[6] + 2, 1i64 << (y.down[6] + 1));
        for i in 0..D {
            w.x[i] += (w.sum[i] + half) >> down;
        }
    }
    if speak {
        norm(w.x.as_ptr(), w.n.as_mut_ptr(), w.fold.as_mut_ptr());
        rows(w.fold.as_ptr(), &m.e, m.es.as_ptr(), w.scores.as_mut_ptr());
    }
}

/// Picks the next token by a throw of `dice`: each counts for e to the power of its score, and what is under a twentieth of
/// the best one's chance isn't in the draw.
pub fn pick(w: &mut Work, dice: u64) -> usize {
    let m = model();
    let mut top = i64::MIN;
    for &s in w.scores.iter() {
        if s > top {
            top = s;
        }
    }
    let reach = (96 << m.cool_down) / m.cool;
    let mut all = 0u64;
    for s in w.scores.iter_mut() {
        let gap = top - *s;
        *s = if gap < reach { m.fine[(((gap * m.cool) >> m.cool_down) & 255) as usize] as i64 } else { 0 };
        all += *s as u64;
    }
    let mut left = dice % all;
    for (i, &s) in w.scores.iter().enumerate() {
        if left < s as u64 {
            return i;
        }
        left -= s as u64;
    }
    0
}

#[cfg(target_os = "solana")]
mod chain;
