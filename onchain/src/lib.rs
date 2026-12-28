//! One GLM-5.2 expert call, worked out inside a Solana program to the bytes a seat returns.
//!
//! A seat multiplies whole numbers (node/src/glm/q4.ts), so a program can do the same sums and get the same integers. This
//! one reads a seat's 20 MB from read-only accounts exactly as they are packed, and keeps its own work in one account.
//! That part (`bench`) is for a test validator. `judge` uses the same rows to settle a disagreement, and is all there is in the
//! program without the `bench` feature.
#![no_std]
#![cfg_attr(target_os = "solana", feature(asm_experimental_arch))]

#[cfg(feature = "bench")]
mod bench;
mod judge;

const HIDDEN: usize = 6144;
const INTER: usize = 2048;
const BLOCK: usize = 64;
const ACT_MAX: f64 = 2047.0;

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
    lamports: *mut u64,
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
        *a = Account { key: at.add(8), signer: *at.add(1) == 1, lamports: at.add(72) as *mut u64, data: at.add(88), len };
        at = at.add(88 + len + 10_240);
        at = at.add(at.align_offset(8) + 8);
    }
    let len = *(at as *const u64) as usize;
    Ok((n, core::slice::from_raw_parts(at.add(8), len)))
}

unsafe fn run(input: *mut u8) -> Result<(), u64> {
    let mut accounts = [const { Account { key: core::ptr::null(), signer: false, lamports: core::ptr::null_mut(), data: core::ptr::null_mut(), len: 0 } }; 4];
    let (n, ix) = unpack(input, &mut accounts)?;
    if n > 0 && !ix.is_empty() && accounts[0].len == judge::DISPUTE {
        return judge::run(&accounts[..n], ix);
    }
    #[cfg(feature = "bench")]
    return bench::run(&accounts, n, ix);
    #[cfg(not(feature = "bench"))]
    fail(4)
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
