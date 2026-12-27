//! One GLM-5.2 expert call, worked out inside a Solana program to the bytes a seat returns.
//!
//! A seat multiplies whole numbers (node/src/glm/q4.ts), so a program can do the same sums and get the same integers. This
//! one reads a seat's 20 MB from read-only accounts exactly as they are packed, and keeps its own work in one account.
//! It is a bench for a test validator: nothing deploys it, and it has no owner checks beyond the runtime's. `judge` uses the
//! same rows to settle a disagreement.
#![no_std]
#![cfg_attr(target_os = "solana", feature(asm_experimental_arch))]

mod judge;

const HIDDEN: usize = 6144;
const INTER: usize = 2048;
const BLOCK: usize = 64;
const ACT_MAX: f64 = 2047.0;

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

/// A block of 64 inputs, folded: four words of six numbers, and one correction.
const FOLDED: usize = (4 * 6 + 1) * 8;

/// Flips a packed weight w into 7 - w, which is never negative.
const FLIP: u64 = 0x7777_7777_7777_7777;
/// Half-bytes 0, 5 and 10 of a word: three weights, 20 bits apart.
const THREE: u64 = 0x0000_0F00_00F0_000F;

#[cfg(target_os = "solana")]
core::arch::global_asm!(include_str!(concat!(env!("OUT_DIR"), "/rows.s")));
extern "C" {
    fn row96(x: *const u8, w: *const u8, s: *const u8, three: u64, flip: u64) -> i64;
    fn row32(x: *const u8, w: *const u8, s: *const u8, three: u64, flip: u64) -> i64;
}

fn fail<T>(code: u64) -> Result<T, u64> {
    Err(code)
}

/// Which input of a block meets half-byte `n` of its word `w`: a byte holds weight c and weight c + 16 of each 32.
const fn meets(w: usize, n: usize) -> usize {
    (w / 2) * 32 + (w % 2) * 8 + n / 2 + (n % 2) * 16
}

/// Folds inputs so that one multiply does three products and adds them: (a + b·2^20 + c·2^40)(z + y·2^20 + x·2^40) has
/// a·x + b·y + c·z at bit 40. A whole block then adds up in one register, as long as its inputs are not all near the top
/// of their range: what is under bit 40 has to stay under 2^39 either way, and the sum itself inside 20 bits. Says whether
/// that holds for every block; where it does not, `plain` does the rows.
unsafe fn fold(x: *const i16, out: *mut i64, blocks: usize) -> bool {
    let mut fits = true;
    for b in 0..blocks {
        let (x, out) = (x.add(b * BLOCK), out.add(b * FOLDED / 8));
        let (mut sum, mut all, mut under) = (0i64, 0i64, 0i64);
        for w in 0..4 {
            for g in 0..5 {
                let at = |n: usize| *x.add(meets(w, g + 5 * n)) as i64;
                let (p, q, r) = (at(0), at(1), at(2));
                sum += p + q + r;
                all += p.abs() + q.abs() + r.abs();
                under += (14 * (q.abs() + r.abs()) << 20) + 14 * r.abs();
                *out.add(w * 6 + g) = -((p << 40) + (q << 20) + r);
            }
            let last = *x.add(meets(w, 15)) as i64;
            sum += last;
            all += last.abs();
            *out.add(w * 6 + 5) = -(last << 40);
        }
        // Σ w·x = 7·Σ x − Σ (7 − w)·x, and half a step so that what is under bit 40 never borrows from it.
        *out.add(24) = ((7 * sum) << 40) + (1 << 39);
        fits &= under < 1 << 39 && 7 * all < 1 << 19;
    }
    fits
}

/// The same row one weight at a time, whatever the inputs are.
unsafe fn plain(x: *const i16, w: *const u8, s: *const u8, blocks: usize) -> i64 {
    let mut acc = 0i64;
    for b in 0..blocks {
        let mut sum = 0i64;
        for word in 0..4 {
            let v = *(w.add(b * 32 + word * 8) as *const u64);
            for n in 0..16 {
                sum += ((v << (60 - 4 * n)) as i64 >> 60) * *x.add(b * BLOCK + meets(word, n)) as i64;
            }
        }
        acc += sum * *(s.add(b * 2) as *const u16) as i64;
    }
    acc
}

/// e^x, step for step as node/src/model/exp.ts does it.
fn exp(mut x: f64) -> f64 {
    let size = if x < 0.0 { -x } else { x };
    let (mut k, mut hi, mut lo) = (0i64, 0.0f64, 0.0f64);
    if size >= 0.3465735912322998 {
        if x == 1.0 {
            return core::f64::consts::E;
        }
        k = if size < 1.0397205352783203 {
            if x < 0.0 { -1 } else { 1 }
        } else {
            (1.44269504088896338700 * x + if x < 0.0 { -0.5 } else { 0.5 }) as i64
        };
        hi = x - k as f64 * 6.93147180369123816490e-1;
        lo = k as f64 * 1.90821492927058770002e-10;
        x = hi - lo;
    } else if size < 3.725290298461914e-9 {
        return 1.0 + x;
    }
    let t = x * x;
    let c = x
        - t * (1.66666666666666019037e-1
            + t * (-2.77777777770155933842e-3
                + t * (6.61375632143793436117e-5 + t * (-1.65339022054652515390e-6 + t * 4.13813679705723846039e-8))));
    if k == 0 {
        return 1.0 - ((x * c) / (c - 2.0) - x);
    }
    (1.0 - (lo - (x * c) / (2.0 - c) - hi)) * f64::from_bits(((0x3ff + k) as u64) << 52)
}

/// JavaScript's Math.round of a number that fits, held to ±2047.
fn whole(v: f64) -> i16 {
    if v >= ACT_MAX {
        return ACT_MAX as i16;
    }
    if v <= -ACT_MAX {
        return -ACT_MAX as i16;
    }
    let down = v as i64 - (v < (v as i64) as f64) as i64;
    (if v - down as f64 >= 0.5 { down + 1 } else { down }) as i16
}

struct Account {
    key: *const u8,
    signer: bool,
    data: *mut u8,
    len: usize,
}

/// What the loader hands over: a count, then each account with its data in place, then the instruction.
unsafe fn unpack<'a>(input: *mut u8, accounts: &mut [Account; 4]) -> Result<(usize, &'a [u8]), u64> {
    let n = *(input as *const u64) as usize;
    if n > 4 {
        return fail(1);
    }
    let mut at = input.add(8);
    for a in accounts.iter_mut().take(n) {
        if *at != 0xff {
            return fail(2);
        }
        let len = *(at.add(80) as *const u64) as usize;
        *a = Account { key: at.add(8), signer: *at.add(1) == 1, data: at.add(88), len };
        at = at.add(88 + len + 10_240);
        at = at.add(at.align_offset(8) + 8);
    }
    let len = *(at as *const u64) as usize;
    Ok((n, core::slice::from_raw_parts(at.add(8), len)))
}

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

unsafe fn run(input: *mut u8) -> Result<(), u64> {
    let mut accounts = [const { Account { key: core::ptr::null(), signer: false, data: core::ptr::null_mut(), len: 0 } }; 4];
    let (n, ix) = unpack(input, &mut accounts)?;
    if n > 0 && ix.len() > 3 && accounts[0].len == judge::DISPUTE {
        return judge::run(&accounts[..n], ix);
    }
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

/// # Safety
/// Called by the runtime with the serialized accounts and instruction.
#[no_mangle]
pub unsafe extern "C" fn entrypoint(input: *mut u8) -> u64 {
    match run(input) {
        Ok(()) => 0,
        Err(code) => code,
    }
}

#[cfg(target_os = "solana")]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    loop {}
}
