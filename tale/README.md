# A fairy-tale writer inside one Solana program

A tiny mixture-of-experts model, trained from nothing on public-domain fairy tales, whose every sum is done inside a Solana program. One transaction writes one word. Nothing here is deployed.

It is shaped like GLM-5.2, very much smaller: three layers, eight experts in each, two woken for each word by a sigmoid router that is kept even by a bias. 1,102,721 weights at four bits each, carried in the program file itself. Everything is whole numbers, so the same seed tells the same tale on any machine.

| | |
|---|---|
| Compute units a word | 1,155,201 to 1,232,788 (a transaction may use 1.4 million) |
| Program file | 621,936 bytes, SBPF v3 |
| Loss on text it never saw | 3.72 nats in floating point, 3.78 in the program's whole numbers |

```bash
# the books (Project Gutenberg, public domain in the US), cut into 2,048 tokens
python3 -I train/prep.py <dir> 2048
clang -O3 -ffast-math -framework Accelerate train/train.c -o train/train
OUT=model.bin ./train/train <dir> 8 - 0.7
DUMP=<dir>/model.dump ./train/train <dir> 0 <dir>/model.bin > sizes.log
python3 -I train/pack.py <dir>/model.dump sizes.log <dir>/vocab.txt tale.bin
cargo run --release --example say -- <dir>/ids.bin 4 1767 494 65 309 240 112 65 281 192
cargo-build-sbf --arch v3 --sbf-out-dir target/chain
cd ../node && node --import tsx --test ../tale/test/chain.test.mts
```

After a rebuild, copy the program to the site, which runs it in the visitor's browser at `/tale/`:

```sh
cp target/chain/quorum_tale.so ../web/public/tale.so   # and bump ?v1 in web/src/lib/tale.worker.ts
```



