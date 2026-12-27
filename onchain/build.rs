//! Writes out the one loop worth writing by hand: a row of 6,144 or 2,048 weights, with no loop left in it. The chain charges
//! one unit an instruction, and the compiler, short of registers, spends a third of them going to memory and back.
use std::fmt::Write;

fn main() {
    let mut s = String::new();
    for blocks in [96usize, 32] {
        // r1 folded inputs, r2 weights, r3 scales, r4 the mask of three, r5 the flip; the answer in r0.
        writeln!(s, ".globl row{blocks}\n.type row{blocks},@function\nrow{blocks}:\nmov64 r0, 0").unwrap();
        for b in 0..blocks {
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
        writeln!(s, "exit\n.size row{blocks}, .-row{blocks}").unwrap();
    }
    let out = std::path::Path::new(&std::env::var("OUT_DIR").unwrap()).join("rows.s");
    std::fs::write(out, s).unwrap();
    println!("cargo:rerun-if-changed=build.rs");
}
