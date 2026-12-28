//! A whole call worked out on the chain: 20 MB of weights in read-only accounts, the work in one more.
use crate::{exp, fail, fold, plain, row32, row96, whole, Account, ACT_MAX, BLOCK, FLIP, FOLDED, HIDDEN, INTER, THREE};

// Where the work account keeps things. Eight-byte aligned.
/// The vector's scale, then the middle's.
const X_SCALE: usize = 0;
const MID_SCALE: usize = 8;
const MID_TOP: usize = 16;
/// Whether the inputs are folded: 0 not yet, 1 yes, 2 too large to add a block at a time, so `plain` reads them as they are.
const HOW_X: usize = 24;
const HOW_MID: usize = 32;
/// 6,144 inputs as int16, as a seat receives them.
const X: usize = 40;
/// The middle once it is int16 again.
const MID: usize = X + HIDDEN * 2;
/// Both, folded three to a number, with each block's correction.
const FOLD_X: usize = MID + INTER * 2;
const FOLD_MID: usize = FOLD_X + (HIDDEN / BLOCK) * FOLDED;
/// Row sums of gate, up and down, then the middle before it is made whole, then the answer.
const GATE: usize = FOLD_MID + (INTER / BLOCK) * FOLDED;
const UP: usize = GATE + INTER * 8;
const DOWN: usize = UP + INTER * 8;
const MIXED: usize = DOWN + HIDDEN * 8;
const OUT: usize = MIXED + INTER * 8;
pub const WORK: usize = OUT + HIDDEN * 4;

/// Row sums, the exact integers a seat's kernel gives.
unsafe fn rows(work: *mut u8, m: &Account, height: usize, blocks: usize, out: usize, from: usize, n: usize) -> Result<(), u64> {
    let (wide, cells) = (blocks * BLOCK / 2, height * blocks * BLOCK / 2);
    if m.len != cells + height * blocks * 2 + height * 4 || from + n > height {
        return fail(3);
    }
    let (x, folded, how) = if blocks == 96 { (X, FOLD_X, HOW_X) } else { (MID, FOLD_MID, HOW_MID) };
    let (out, how) = (work.add(out) as *mut i64, *(work.add(how) as *const u64));
    if how == 0 {
        return fail(11);
    }
    for r in from..from + n {
        let (w, s) = (m.data.add(r * wide), m.data.add(cells + r * blocks * 2));
        *out.add(r) = match (how, blocks) {
            (1, 96) => row96(work.add(folded), w, s, THREE, FLIP),
            (1, _) => row32(work.add(folded), w, s, THREE, FLIP),
            _ => plain(work.add(x) as *const i16, w, s, blocks),
        };
    }
    Ok(())
}

pub unsafe fn run(accounts: &[Account; 4], n: usize, ix: &[u8]) -> Result<(), u64> {
    if n == 0 || ix.len() < 5 || accounts[0].len != WORK {
        return fail(4);
    }
    let work = accounts[0].data;
    let from = u16::from_le_bytes([ix[1], ix[2]]) as usize;
    let count = u16::from_le_bytes([ix[3], ix[4]]) as usize;
    let f = |at: usize| work.add(at) as *mut f64;
    match ix[0] {
        // The question arrives: the vector's scale and its int16s, a piece at a time.
        0 => {
            let bytes = &ix[5..];
            if bytes.len() != count || from + count > MID {
                return fail(5);
            }
            core::ptr::copy_nonoverlapping(bytes.as_ptr(), work.add(from), count);
            *(work.add(HOW_X) as *mut u64) = 0;
            *(work.add(HOW_MID) as *mut u64) = 0;
        }
        1 => *(work.add(HOW_X) as *mut u64) = 2 - fold(work.add(X) as *const i16, work.add(FOLD_X) as *mut i64, HIDDEN / BLOCK) as u64,
        2 => rows(work, &accounts[1], INTER, 96, GATE, from, count)?,
        3 => rows(work, &accounts[1], INTER, 96, UP, from, count)?,
        // silu(gate) · up, with each row's unit at the end of its matrix.
        4 => {
            if n < 3 || from + count > INTER {
                return fail(6);
            }
            let unit = |a: &Account, r: usize| *(a.data.add(a.len - (INTER - r) * 4) as *const f32) as f64;
            let scale = *f(X_SCALE);
            let mut top = if from == 0 { 0.0 } else { *f(MID_TOP) };
            for r in from..from + count {
                let g = *(work.add(GATE) as *const i64).add(r) as f64 * unit(&accounts[1], r) * scale;
                let u = *(work.add(UP) as *const i64).add(r) as f64 * unit(&accounts[2], r) * scale;
                if !(g < 700.0 && g > -700.0) {
                    return fail(7);
                }
                let m = g / (1.0 + exp(-g)) * u;
                *f(MIXED).add(r) = m;
                let size = if m < 0.0 { -m } else { m };
                if size > top {
                    top = size;
                }
            }
            *f(MID_TOP) = top;
        }
        5 => {
            if from + count > INTER {
                return fail(8);
            }
            let s = *f(MID_TOP) / ACT_MAX;
            *f(MID_SCALE) = s;
            *(work.add(HOW_MID) as *mut u64) = 0;
            let mid = work.add(MID) as *mut i16;
            for r in from..from + count {
                *mid.add(r) = if s == 0.0 { 0 } else { whole(*f(MIXED).add(r) / s) };
            }
        }
        6 => *(work.add(HOW_MID) as *mut u64) = 2 - fold(work.add(MID) as *const i16, work.add(FOLD_MID) as *mut i64, INTER / BLOCK) as u64,
        7 => rows(work, &accounts[1], HIDDEN, 32, DOWN, from, count)?,
        8 => {
            if n < 2 || from + count > HIDDEN {
                return fail(9);
            }
            let (m, scale) = (&accounts[1], *f(MID_SCALE));
            for r in from..from + count {
                let unit = *(m.data.add(m.len - (HIDDEN - r) * 4) as *const f32) as f64;
                *(work.add(OUT) as *mut f32).add(r) = (*(work.add(DOWN) as *const i64).add(r) as f64 * unit * scale) as f32;
            }
        }
        _ => return fail(10),
    }
    Ok(())
}
