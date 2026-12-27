//! Two computers answered the same call and their answers differ. This decides who is right by doing one row of it.
//!
//! Each side signs three fingerprints on the way through the call: the middle before it is rounded, the middle in whole
//! numbers, and the answer. The first of the three they do not share says which step to look at, and any place where it
//! differs says which row. The program checks everything it is handed against fingerprints and trusts nobody who hands it over.
//! A bench: no money moves, and nobody is timed out for keeping quiet.
use crate::{exp, fail, fold, plain, row32, row96, whole, Account, ACT_MAX, BLOCK, FLIP, FOLDED, HIDDEN, INTER, THREE};

const STATE: usize = 0;
const VERDICT: usize = 8;
const ROOT: usize = 16;
const SEAT: usize = 48;
const ASKED: usize = 56;
const CLAIMS: usize = 88;
/// Who, then the fingerprints of the middle, of the middle in whole numbers, and of the answer.
const CLAIM: usize = 4 * 32;
const EVIDENCE: usize = CLAIMS + 2 * CLAIM;
pub const DISPUTE: usize = EVIDENCE + 21_504;

const ROWS: usize = 2 * INTER + HIDDEN;
const ROW_LEVELS: usize = 14;
const SEAT_LEVELS: usize = 15;
const LEAF: usize = 64;

type Hash = [u8; 32];

/// The runtime gives a program 32 KB of heap for each instruction. Folded inputs lie at its start, and a list of up to 256
/// fingerprints in its last quarter.
const HEAP: *mut u8 = 0x3_0000_0000 as *mut u8;
const LISTS: usize = 0x3_0000_6000;

#[allow(improper_ctypes)] // The runtime reads a slice the way Rust lays one out here: an address and a length.
extern "C" {
    fn sol_sha256(parts: *const &[u8], count: u64, out: *mut u8) -> u64;
}
fn sha(parts: &[&[u8]]) -> Hash {
    let mut out = [0u8; 32];
    unsafe { sol_sha256(parts.as_ptr(), parts.len() as u64, out.as_mut_ptr()) };
    out
}
fn pair(a: &[u8], b: &[u8]) -> Hash {
    sha(&[&[1], a, b])
}
fn leaf(index: usize, bytes: &[u8]) -> Hash {
    sha(&[&[0], &(index as u32).to_le_bytes(), bytes])
}
fn climb(mut h: Hash, mut index: usize, proof: &[u8]) -> Hash {
    for p in proof.chunks_exact(32) {
        h = if index & 1 == 1 { pair(p, &h) } else { pair(&h, p) };
        index >>= 1;
    }
    h
}
/// The fingerprint of a list that is here in full, 64 bytes a leaf, an odd last one paired with itself.
unsafe fn whole_list(first: &[u8], rest: &[u8]) -> Hash {
    let level = LISTS as *mut Hash;
    if (first.len() + rest.len()).div_ceil(LEAF) > 256 {
        return [0; 32];
    }
    let mut n = 0;
    for part in first.chunks(LEAF).chain(rest.chunks(LEAF)) {
        *level.add(n) = leaf(n, part);
        n += 1;
    }
    while n > 1 {
        for i in 0..n.div_ceil(2) {
            let a = *level.add(2 * i);
            let b = if 2 * i + 1 < n { *level.add(2 * i + 1) } else { a };
            *level.add(i) = pair(&a, &b);
        }
        n = n.div_ceil(2);
    }
    *level
}

/// Reads evidence front to back.
struct Reader<'a>(&'a [u8]);
impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], u64> {
        if self.0.len() < n {
            return fail(40);
        }
        let (a, b) = self.0.split_at(n);
        self.0 = b;
        Ok(a)
    }
    /// One leaf of a list somebody signed for.
    fn opened(&mut self, root: &[u8], index: usize, levels: usize) -> Result<&'a [u8], u64> {
        let (bytes, proof) = (self.take(LEAF)?, self.take(levels * 32)?);
        if climb(leaf(index, bytes), index, proof) != root {
            return fail(41);
        }
        Ok(bytes)
    }
    /// One row of the seat's weights, and that it is the model's: (weights, scales, unit).
    fn row(&mut self, d: &[u8], matrix: usize, r: usize, cols: usize) -> Result<(&'a [u8], &'a [u8], f64), u64> {
        let bytes = self.take(cols / 2 + cols / BLOCK * 2 + 4)?;
        let (seat, proof) = (u32::from_le_bytes(d[SEAT..SEAT + 4].try_into().unwrap()), self.take((ROW_LEVELS + SEAT_LEVELS) * 32)?);
        let h = sha(&[b"quorum/row/1", &seat.to_le_bytes(), &[matrix as u8], &(r as u16).to_le_bytes(), bytes]);
        let of_seat = climb(h, matrix * INTER + r, &proof[..ROW_LEVELS * 32]);
        if climb(of_seat, seat as usize, &proof[ROW_LEVELS * 32..]) != d[ROOT..ROOT + 32] {
            return fail(42);
        }
        let (w, rest) = bytes.split_at(cols / 2);
        let (s, unit) = rest.split_at(cols / BLOCK * 2);
        Ok((w, s, f32::from_le_bytes(unit.try_into().unwrap()) as f64))
    }
}

unsafe fn sum(folded: bool, x: &[u8], w: &[u8], s: &[u8]) -> i64 {
    let blocks = s.len() / 2;
    match (folded, blocks) {
        (true, 96) => row96(HEAP, w.as_ptr(), s.as_ptr(), THREE, FLIP),
        (true, _) => row32(HEAP, w.as_ptr(), s.as_ptr(), THREE, FLIP),
        _ => plain(x.as_ptr() as *const i16, w.as_ptr(), s.as_ptr(), blocks),
    }
}
unsafe fn folded(x: &[u8]) -> bool {
    const { assert!(HIDDEN / BLOCK * FOLDED < 0x6000) };
    fold(x.as_ptr() as *const i16, HEAP as *mut i64, x.len() / 2 / BLOCK)
}

fn f64_at(b: &[u8], i: usize) -> u64 {
    u64::from_le_bytes(b[i * 8..i * 8 + 8].try_into().unwrap())
}

/// The bits the disputed number should have, and what each side said it was.
unsafe fn work_out(d: &[u8], step: u8, at: usize) -> Result<(u64, u64, u64), u64> {
    let claim = |side: usize, which: usize| &d[CLAIMS + side * CLAIM + 32 * which..][..32];
    let same = |which: usize| claim(0, which) == claim(1, which);
    let mut e = Reader(&d[EVIDENCE..]);
    match step {
        // The middle: silu(gate · x) · (up · x), one number of 2,048.
        1 => {
            if same(1) || at >= INTER {
                return fail(43);
            }
            let asked = e.take(8 + HIDDEN * 2)?;
            if sha(&[asked]) != d[ASKED..ASKED + 32] {
                return fail(44);
            }
            let (scale, x) = (f64::from_bits(f64_at(asked, 0)), &asked[8..]);
            let (a, b) = (e.opened(claim(0, 1), at / 8, 8)?, e.opened(claim(1, 1), at / 8, 8)?);
            let (gate, up) = (e.row(d, 0, at, HIDDEN)?, e.row(d, 1, at, HIDDEN)?);
            let quick = folded(x);
            let g = sum(quick, x, gate.0, gate.1) as f64 * gate.2 * scale;
            let u = sum(quick, x, up.0, up.1) as f64 * up.2 * scale;
            if !(g < 700.0 && g > -700.0) {
                return fail(45);
            }
            Ok(((g / (1.0 + exp(-g)) * u).to_bits(), f64_at(a, at % 8), f64_at(b, at % 8)))
        }
        // The middle in whole numbers: its scale (place 0) or one of the 2,048 (places 1 on).
        2 => {
            if !same(1) || same(2) || at > INTER {
                return fail(46);
            }
            let mixed = e.take(INTER * 8)?;
            if whole_list(&[], mixed) != claim(0, 1) {
                return fail(47);
            }
            let mut top = 0u64;
            for i in 0..INTER {
                // Without its sign, a float's bits order the way the float does.
                top = top.max(*(mixed.as_ptr() as *const u64).add(i) & (u64::MAX >> 1));
            }
            let s = f64::from_bits(top) / ACT_MAX;
            let page = if at == 0 { 0 } else { 1 + (at - 1) / 32 };
            let (a, b) = (e.opened(claim(0, 2), page, 7)?, e.opened(claim(1, 2), page, 7)?);
            if at == 0 {
                return Ok((s.to_bits(), f64_at(a, 0), f64_at(b, 0)));
            }
            let n = if s == 0.0 { 0 } else { whole(f64::from_bits(f64_at(mixed, at - 1)) / s) };
            let said = |p: &[u8]| u16::from_le_bytes([p[(at - 1) % 32 * 2], p[(at - 1) % 32 * 2 + 1]]) as u64;
            Ok((n as u16 as u64, said(a), said(b)))
        }
        // The answer: down · middle, one number of 6,144.
        3 => {
            if !same(1) || !same(2) || same(3) || at >= HIDDEN {
                return fail(48);
            }
            let (head, mid) = (e.take(LEAF)?, e.take(INTER * 2)?);
            if whole_list(head, mid) != claim(0, 2) {
                return fail(49);
            }
            let (a, b) = (e.opened(claim(0, 3), at / 16, 9)?, e.opened(claim(1, 3), at / 16, 9)?);
            let down = e.row(d, 2, at, INTER)?;
            let n = (sum(folded(mid), mid, down.0, down.1) as f64 * down.2 * f64::from_bits(f64_at(head, 0))) as f32;
            let said = |p: &[u8]| u32::from_le_bytes(p[at % 16 * 4..at % 16 * 4 + 4].try_into().unwrap()) as u64;
            Ok((n.to_bits() as u64, said(a), said(b)))
        }
        _ => fail(50),
    }
}

pub unsafe fn run(accounts: &[Account], ix: &[u8]) -> Result<(), u64> {
    let d = core::slice::from_raw_parts_mut(accounts[0].data, DISPUTE);
    match ix[0] {
        // A dispute about one call: the model's row fingerprint, the seat, and what was asked.
        20 => {
            if d[STATE] != 0 || ix.len() != 1 + 32 + 4 + 32 {
                return fail(30);
            }
            d[ROOT..ROOT + 32].copy_from_slice(&ix[1..33]);
            d[SEAT..SEAT + 4].copy_from_slice(&ix[33..37]);
            d[ASKED..ASKED + 32].copy_from_slice(&ix[37..69]);
            d[STATE] = 1;
        }
        // A side signs for its three fingerprints, once.
        21 => {
            let side = ix[1] as usize;
            if side > 1 || ix.len() != 2 + 96 || accounts.len() < 2 || !accounts[1].signer || d[STATE] == 0 || d[STATE] & (2 << side) != 0 {
                return fail(31);
            }
            let c = &mut d[CLAIMS + side * CLAIM..][..CLAIM];
            c[..32].copy_from_slice(core::slice::from_raw_parts(accounts[1].key, 32));
            c[32..].copy_from_slice(&ix[2..]);
            d[STATE] |= 2 << side;
        }
        // Anybody hands over evidence, a piece at a time.
        22 => {
            let at = EVIDENCE + u16::from_le_bytes([ix[1], ix[2]]) as usize;
            if at + ix.len() - 3 > DISPUTE {
                return fail(32);
            }
            d[at..at + ix.len() - 3].copy_from_slice(&ix[3..]);
        }
        // One row, and the verdict: 1 or 2 for the side that was right, 3 if neither was.
        23 => {
            if d[STATE] != 7 || d[VERDICT] != 0 {
                return fail(33);
            }
            let (right, a, b) = work_out(d, ix[1], u16::from_le_bytes([ix[2], ix[3]]) as usize)?;
            if a == b {
                return fail(34);
            }
            d[VERDICT] = if a == right { 1 } else if b == right { 2 } else { 3 };
        }
        _ => return fail(35),
    }
    Ok(())
}

const _: () = assert!(ROWS <= 1 << ROW_LEVELS && ROWS > 1 << (ROW_LEVELS - 1));
