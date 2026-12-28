//! Writes out the one loop worth writing by hand: a row of 6,144 or 2,048 weights, with no loop left in it. The chain charges
//! one unit an instruction, and the compiler, short of registers, spends a third of them going to memory and back.
use std::fmt::Write;

fn main() {
    let mut s = String::new();
    // The bench does ten thousand rows, so there the loop over a row's blocks is written out as well. The referee does two at
    // the most: it takes 500 units more for a row, and a seventh of the room, which is paid for by the byte.
    let long = std::env::var("CARGO_FEATURE_BENCH").is_ok();
    for blocks in [96usize, 32] {
        // r1 folded inputs, r2 weights, r3 scales, r4 the mask of three, r5 the flip; the answer in r0.
        writeln!(s, ".globl row{blocks}\n.type row{blocks},@function\nrow{blocks}:\nmov64 r0, 0").unwrap();
        if !long {
            writeln!(s, "add64 r10, -64\nmov64 r9, r3\nadd64 r9, {}\nstxdw [r10 + 56], r9\nblock{blocks}:", blocks * 2).unwrap();
        }
        for b in 0..if long { blocks } else { 1 } {
            let x = b * 200;
            writeln!(s, "ldxdw r9, [r1 + {}]", x + 192).unwrap();
            for w in 0..4 {
                writeln!(s, "ldxdw r6, [r2 + {}]\nxor64 r6, r5", b * 32 + w * 8).unwrap();
                for g in 0..6 {
                    match g {
                        0 => writeln!(s, "mov64 r7, r6\nand64 r7, r4").unwrap(),
                        5 => writeln!(s, "rsh64 r6, 60").unwrap(),
                        _ => writeln!(s, "mov64 r7, r6\nrsh64 r7, {}\nand64 r7, r4", 4 * g).unwrap(),
                    }
                    let r = if g == 5 { "r6" } else { "r7" };
                    writeln!(s, "ldxdw r8, [r1 + {}]\nlmul64 {r}, r8\nadd64 r9, {r}", x + (w * 6 + g) * 8).unwrap();
                }
            }
            writeln!(s, "lsh64 r9, 4\narsh64 r9, 44\nldxh w8, [r3 + {}]\nlmul64 r9, r8\nadd64 r0, r9", b * 2).unwrap();
        }
        if !long {
            writeln!(s, "add64 r1, 200\nadd64 r2, 32\nadd64 r3, 2\nldxdw r9, [r10 + 56]\njne r3, r9, block{blocks}").unwrap();
        }
        writeln!(s, "exit\n.size row{blocks}, .-row{blocks}").unwrap();
    }
    let out = std::path::Path::new(&std::env::var("OUT_DIR").unwrap()).join("rows.s");
    std::fs::write(out, s).unwrap();
    println!("cargo:rerun-if-changed=build.rs");
}
