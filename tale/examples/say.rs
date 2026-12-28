//! Runs the program's own arithmetic on this machine: how well it guesses text it never saw, and a few tales.
//! cargo run --release --example say -- <ids.bin> [how many] [first tokens…]
use quorum_tale::{letters, pick, think, Work, KV, T, V};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let raw = std::fs::read(&args[0]).unwrap();
    let ids: Vec<usize> = raw.chunks(2).map(|c| c[0] as usize | (c[1] as usize) << 8).collect();
    let mut w: Box<Work> = unsafe { Box::new(std::mem::zeroed()) };
    let mut kv = vec![0i64; KV];
    // The blocks train.c keeps back.
    let kept: Vec<usize> = (0..ids.len() / 21_000).filter(|b| b % 25 == 7).collect();
    let (mut loss, mut n) = (0f64, 0);
    let step = quorum_tale::nats();
    for (i, b) in kept.iter().cycle().take(80).enumerate() {
        let at = b * 21_000 + (i * 1_237) % 20_000;
        for t in 0..T {
            unsafe { think(&mut w, kv.as_mut_ptr(), t, ids[at + t], true) };
            let top = *w.scores.iter().max().unwrap();
            let all: f64 = w.scores.iter().map(|s| (-((top - s) as f64) * step).exp()).sum();
            loss += (top - w.scores[ids[at + t + 1]]) as f64 * step + all.ln();
            n += 1;
        }
    }
    println!("unseen, in whole numbers: {:.3} over {n} tokens", loss / n as f64);
    let start: Vec<usize> = args.iter().skip(2).map(|a| a.parse().unwrap()).collect();
    let mut dice = 88172645463325252u64;
    for i in 0..args.get(1).map_or(4, |a| a.parse().unwrap()) {
        let mut text = Vec::new();
        let mut next = 0usize;
        for at in 0..220 {
            let given = start.get(at).copied();
            unsafe { think(&mut w, kv.as_mut_ptr(), at, next, given.is_none()) };
            next = given.unwrap_or_else(|| {
                dice ^= dice << 13;
                dice ^= dice >> 7;
                dice ^= dice << 17;
                pick(&mut w, dice)
            });
            assert!(next < V);
            if next == 0 {
                break;
            }
            text.extend_from_slice(letters(next));
        }
        println!("\n[{i}] {}", String::from_utf8_lossy(&text));
    }
}
