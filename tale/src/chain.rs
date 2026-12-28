//! What the runtime calls, and the account a tale is written in.
use crate::{letters, pick, think, Work, KV, L, V};

/// 0 for an account nobody opened, 1 while the tale goes on, 2 when it has ended.
const STATE: usize = 0;
const AUTHOR: usize = 8;
const SEED: usize = 40;
/// How many tokens have been thought through, and the one that is next.
const COUNT: usize = 72;
const NEXT: usize = 80;
/// How many letters there are, which experts woke for the last token, and the letters.
const LENGTH: usize = 88;
const WOKE: usize = 96;
const TEXT: usize = 104;
const KEPT: usize = 4096;
const SIZE: usize = KEPT + KV * 8;

/// The 32 KB a program gets for each instruction.
const HEAP: *mut Work = 0x3_0000_0000 as *mut Work;
const _: () = assert!(core::mem::size_of::<Work>() <= 32 * 1024);

/// Syscalls go by number since SBPF v3: murmur3 of the name.
unsafe fn sha256(parts: &[&[u8]], out: *mut u8) {
    core::mem::transmute::<usize, unsafe extern "C" fn(*const u8, u64, *mut u8) -> u64>(0x11f4_9d86)(parts.as_ptr() as *const u8, parts.len() as u64, out);
}

struct Account {
    key: *const u8,
    signer: bool,
    lamports: *mut u64,
    data: *mut u8,
    len: usize,
}

unsafe fn same(a: *const u8, b: *const u8) -> bool {
    (0..4).all(|i| *(a as *const u64).add(i) == *(b as *const u64).add(i))
}

unsafe fn add(data: *mut u8, token: usize) -> Result<(), u64> {
    let n = *(data.add(LENGTH) as *const u64) as usize;
    let s = letters(token);
    if TEXT + n + s.len() > KEPT {
        return Err(5);
    }
    for (i, &c) in s.iter().enumerate() {
        *data.add(TEXT + n + i) = c;
    }
    *(data.add(LENGTH) as *mut u64) = (n + s.len()) as u64;
    Ok(())
}

unsafe fn run(input: *mut u8) -> Result<(), u64> {
    if *(input as *const u64) != 2 {
        return Err(1);
    }
    let mut p = input.add(8);
    let mut next = || -> Result<Account, u64> {
        if *p != 0xff {
            return Err(1);
        }
        let len = *(p.add(80) as *const u64) as usize;
        let a = Account { key: p.add(8), signer: *p.add(1) != 0, lamports: p.add(72) as *mut u64, data: p.add(88), len };
        p = p.add(88 + len + 10_240 + len.wrapping_neg() % 8 + 8);
        Ok(a)
    };
    let (tale, author) = (next()?, next()?);
    let len = *(p as *const u64) as usize;
    let ask = core::slice::from_raw_parts(p.add(8), len);
    // The program's own address comes after what it is asked.
    let me = p.add(8 + len);
    let owner = tale.key.add(32);
    if !(0..32).all(|i| *owner.add(i) == *me.add(i)) || tale.len != SIZE || !author.signer {
        return Err(2);
    }
    let d = tale.data;
    let state = d.add(STATE) as *mut u64;
    if *state != 0 && !same(d.add(AUTHOR), author.key) {
        return Err(2);
    }
    let (count, pending) = (d.add(COUNT) as *mut u64, d.add(NEXT) as *mut u64);
    match (ask.first(), *state) {
        // Opens a tale, or starts over: the seed settles every throw of the dice from here on.
        (Some(0), _) if len == 33 => {
            for i in 0..32 {
                *d.add(AUTHOR + i) = *author.key.add(i);
                *d.add(SEED + i) = ask[1 + i];
            }
            *count = 0;
            *pending = 0;
            *(d.add(LENGTH) as *mut u64) = 0;
            *state = 1;
            Ok(())
        }
        // A token its author hands over: how the tale begins.
        (Some(1), 1) if len == 3 => {
            let token = ask[1] as usize | (ask[2] as usize) << 8;
            if token == 0 || token >= V {
                return Err(3);
            }
            let w = &mut *HEAP;
            think(w, d.add(KEPT) as *mut i64, *count as usize, *pending as usize, false);
            wake(d, w);
            *count += 1;
            *pending = token as u64;
            add(d, token)
        }
        // A token of its own.
        (Some(2), 1) if len == 1 => {
            let w = &mut *HEAP;
            think(w, d.add(KEPT) as *mut i64, *count as usize, *pending as usize, true);
            wake(d, w);
            let (mut dice, n) = ([0u64; 4], *count);
            sha256(&[core::slice::from_raw_parts(d.add(SEED), 32), &n.to_le_bytes()], dice.as_mut_ptr() as *mut u8);
            let token = pick(w, dice[0]);
            *count += 1;
            *pending = token as u64;
            if token == 0 {
                *state = 2;
            }
            add(d, token)
        }
        // Gives the deposit back.
        (Some(3), 1 | 2) if len == 1 => {
            *author.lamports += *tale.lamports;
            *tale.lamports = 0;
            *state = 0;
            Ok(())
        }
        _ => Err(4),
    }
}

unsafe fn wake(d: *mut u8, w: &Work) {
    for i in 0..2 * L {
        *d.add(WOKE + i) = w.woke[i];
    }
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

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    loop {}
}
