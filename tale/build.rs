//! Writes out the loop nearly all the work is in: rows of weights against folded inputs. The chain charges a unit an
//! instruction, so a row has no loop left in it and everything stays in registers.
use std::fmt::Write;

fn main() {
    let mut s = String::new();
    for words in [5usize, 14] {
        // r1 folded inputs, r2 weights, r3 scales, r4 where the answers go, r5 where the scales end.
        writeln!(s, ".globl rows{words}\n.type rows{words},@function\nrows{words}:\nlddw r9, 0xF0000F0000F\nrow{words}:\nldxdw r0, [r1 + {}]", words * 48).unwrap();
        for w in 0..words {
            writeln!(s, "ldxdw r6, [r2 + {}]", w * 8).unwrap();
            for g in 0..6 {
                match g {
                    0 => writeln!(s, "mov64 r7, r6\nand64 r7, r9").unwrap(),
                    5 => writeln!(s, "rsh64 r6, 60").unwrap(),
                    _ => writeln!(s, "mov64 r7, r6\nrsh64 r7, {}\nand64 r7, r9", 4 * g).unwrap(),
                }
                let r = if g == 5 { "r6" } else { "r7" };
                writeln!(s, "ldxdw r8, [r1 + {}]\nmul64 {r}, r8\nadd64 r0, {r}", (w * 6 + g) * 8).unwrap();
            }
        }
        writeln!(s, "lsh64 r0, 4\narsh64 r0, 44\nldxh r8, [r3 + 0]\nmul64 r0, r8\nstxdw [r4 + 0], r0").unwrap();
        writeln!(s, "add64 r2, {}\nadd64 r3, 2\nadd64 r4, 8\njne r3, r5, row{words}\nexit\n.size rows{words}, .-rows{words}", words * 8).unwrap();
    }
    let out = std::path::Path::new(&std::env::var("OUT_DIR").unwrap()).join("rows.s");
    std::fs::write(out, s).unwrap();
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=tale.bin");
}
