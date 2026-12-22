# The GLM-5.2 seat runtime: plan

Status: **the seat's arithmetic is built, the rest is a plan**. `node/src/glm/q4.ts` computes one GLM-5.2-size expert at 4 bits (see §6). The toy chamber (node/, 80 seats) runs end to end today. Serving GLM-5.2 needs the real weights, which are not downloaded or run on the development machine where this repo was started (company machine policy). The work below happens on the founder's machine or a rented server.

Colibri (github.com/JustVugg/colibri, Apache-2.0) already runs GLM-5.2 on one machine with experts in GPU, RAM or streamed from NVMe. Quorum adds a fourth place an expert can be: **in another holder's RAM**. Both halves below are a fork of Colibri, credited in NOTICE.

## 1. Floor side: a remote expert tier

Where Colibri resolves the routed experts for a layer and fetches each one (GPU cache, RAM cache, or an NVMe read), add one more source:

```
for each routed expert e of layer L:
    if e is resident locally: compute locally            (as today)
    else if remote tier is on: batch e into the call for the seat holder chosen for (L, e)
    else: stream from disk                               (as today)
send each holder one request: layer, seat list, routing weights, normalised hidden vector (fp16)
receive per-seat outputs (fp16), add in seat order with the router weights
```

Rules the patch must keep:

- **Fixed reduction order.** Outputs are added in ascending expert index regardless of arrival order, so a split run is bit-identical to a local run with the same kernels.
- **Same kernels both sides.** Seats run the same quantised SwiGLU kernel as the floor. A seat on different hardware must reproduce the reference bits (CPU path) or be checked with a tolerance the floor publishes; the rehearsal uses exact equality.
- **Fallback.** If a seat does not answer within its deadline, the floor computes that expert from disk like Colibri does today. A slow chamber is never worse than a laptop alone.
- **Prefill batching.** During prompt prefill, many tokens share each layer's call: one request carries a matrix of hidden vectors.

## 2. Seat side: `coli seat`

A seat process loads only its claimed experts into RAM (about 20 MB each at 4-bit), checks each blob against the model's weights root, and serves the call protocol from `node/src/seat/server.ts` (credit, tallies, 402 to ask for payment). 16 GB of free RAM holds about 800 seats; two 256 GB servers hold the whole model.

## 3. Weight distribution

Seat holders download only the experts they claim, from any mirror. Every blob is checked against the Merkle root on chain before it is served. The floor downloads nothing but its own 10 GB.

## 4. Routing statistics and the front bench

Run GLM-5.2 over a public prompt set (published with the counts), count calls per seat, and mark the top 5% (960 seats) with `set_front`. Re-measure when the prompt set or model changes.

## 5. Order of work

1. Floor patch behind a flag, local loopback seats, bit-equality check against stock Colibri on the same prompts.
2. `coli seat` with the existing tally protocol; rehearsal on two machines on one LAN.
3. Public prompt set, routing counts, front bench on the toy validator, then devnet.
4. Seed seats (the team's machines) on mainnet before the token, so the chamber answers from day one.

## 6. What exists: the seat kernel (2026-12-22)

`node/src/glm/q4.wat` and `q4.ts` compute one routed expert of GLM-5.2's shape: gate and up (2,048 × 6,144), down (6,144 × 2,048), SiLU between them.

- **Format.** 4-bit weights (-7..7) in blocks of 64. A block has a 16-bit integer scale, a row has one float32 unit. One seat is 20,094,976 bytes; 19,200 are 385.8 GB, which is the figure MECHANISM.md uses.
- **Exact.** Inputs are 12-bit integers, so a block sum is at most 917,056 and a whole row stays under 2^43. The row sum is an integer in an int64 that a float64 holds exactly: the order of additions cannot change it. The WebAssembly kernel and a plain JavaScript loop give the same bytes (`test/glm-q4.test.ts`, and once more on a full-size seat in the benchmark).
- **Speed.** `npx tsx devtools/glm-bench.ts`, MacBook Pro M4, Node 22: see the numbers on quorumchamber.com/fast. No GPU, and only WebAssembly SIMD, so any laptop with Node runs it.
- **On the real weights (2026-12-22).** `devtools/glm-real.ts` reads single experts out of the published checkpoint by byte range (about 75 MB each), packs them and compares the seat's answer with the original 16-bit weights. It runs on a GitHub machine (`gh workflow run glm-real.yml`), never on a laptop we work from. Eight experts spread from the first expert layer to the last (seats 0, 2741, 5482, 8223, 10964, 13705, 16446, 19199), 16 random inputs each: mean cosine similarity 0.985 to 0.989, relative error 0.149 to 0.174, WebAssembly and plain JavaScript byte-equal on all eight, 5.1 ms a call on that machine (AMD EPYC 7763). Random inputs, one expert at a time: this says a packed expert answers like the original, not yet how the whole model writes.
- **One whole layer (2026-12-22).** `devtools/glm-layer.ts` did the same for all 256 experts of layer 3, the first expert layer, and added the model's own gate: for 64 random inputs it scores all 256 experts (sigmoid, plus the published bias), takes the top 8, weighs them the way the config says (normalised, × 2.5) and sums their answers. The layer's expert sum computed by packed seats against the original weights: cosine similarity 0.992 on average (0.989 to 0.993), relative error 0.131. Per expert: 0.988 on average (0.983 to 0.992). The 256 seats are 5,144,313,856 bytes. The layer's weights root is `3699ec39…a3454c`; all 256 leaf hashes and per-expert scores are in `docs/glm/layer-3.json`. Four processes on two GitHub machines, about 5 minutes (`gh workflow run glm-layer.yml -f layer=3`). `quorum expert 117`, run on another machine, lands on the same leaf hash. A first pass gave other hashes (`cf7baee8…`) with the same scores: the packer was made faster in between and rounded ties the other way, which only shows on 16-bit weights. The bytes are now pinned by a test, because two holders of a seat have to pack it alike. The shared expert and attention stay on the floor and are not part of this check.
- **What the real weights caught.** `seatExpert` read the row units through `Buffer.slice().buffer`, which starts at byte 0 of the parent, so a seat that arrived as a Buffer answered with the wrong units. The kernel and the plain JavaScript check were wrong in the same way, so made-up weights never showed it. Fixed, with a test that compares a packed seat with the weights it came from.
- **Fitted scales.** Each block's scale is now the one that loses least (`fitScale`), not the largest weight divided by 7. On the same eight experts the relative error fell from 0.157-0.190 to 0.149-0.174. Packing takes 6 s a seat instead of 0.7 s; serving speed does not change.

- **Behind the seat server** (`node/src/glm/runtime.ts`). `Seat` now takes a `Runtime`, so the tabs, credit, vouchers and tallies are the same code for the toy model and for GLM-5.2. A GLM-5.2 call travels as bytes instead of JSON: `content-type: application/octet-stream`, the seats in `x-quorum-seats`, 12,292 bytes each way for 6,144 numbers. `GlmRuntime.load` checks every packed seat against the model's weights root before it serves it. Through the server on the same MacBook: 1.91 ms median a call, kernel included.

**Where a holder's seats come from.** Nobody has to host packed copies. Packing gives the same bytes on every machine, so a holder's own machine reads its experts out of the published files (75.5 MB each), packs them and keeps them in `~/.quorum/glm/<seat>.q4` (`src/glm/shelf.ts`). The model's account holds the root over all 19,200 fingerprints; the list of fingerprints can be fetched from anywhere, because it is refused unless it adds up to that root. A file that is missing, damaged or swapped is packed again, and one that does not come out as the seat on chain is neither kept nor served. `quorum expert` writes into the same place, so an expert tried today is a seat already on disk.

- **The floor's half (2026-12-22).** `src/glm/floor.ts` is everything a seat doesn't do: attention, the gates, the shared expert, the embeddings and the output head, about 18B of the 744B weights. GLM-5.2's sparse attention keeps the best 2,048 earlier tokens (`index_topk`), so for conversations up to 2,048 tokens it is plain attention, and that is what this floor computes; it refuses longer ones until the indexer is written. Two details that are easy to get wrong: the rotary part turns neighbouring pairs, and the two norms inside attention use eps 1e-6 while the layer norms use the config's 1e-5. `test/glm-floor.test.ts` holds it to the published implementation: a small random model with the same architecture is run through `GlmMoeDsaForCausalLM` on GitHub (`devtools/glm-tiny.py`, transformers 5.27.1) and every logit of every token has to match within 5e-4. Four deliberate mistakes in the floor each fail that test.
- **A whole answer, one word at a time.** `devtools/glm-word.ts` reads the model a layer at a time from the published files (it never fits on one machine), lets the floor route, and sends each expert's work through the real seat runtime: packed as a holder packs it, checked against its fingerprint in `docs/glm`, asked with the wire's own 12,292 bytes. The unpacked experts answer the same sentence next to it, so the two next words can be compared. `.github/workflows/glm-word.yml` runs it and can go on from an earlier run.

- **All 19,200 seats packed (2026-12-22).** `docs/glm/layer-3.json` to `layer-77.json`, agreement 0.9851 to 0.9917 a layer. Their root is `47ea548c040d165256b2a8608205b34c2c5dc25743683d01fb6f57e6be33f51a` (`node/devtools/glm-root.ts`), made from revision `cf457fa7…` of the published files, which the code now reads by hash. `docs/glm/weights-root.json` is the file `mainnet.ts list-model` takes; a dry run against mainnet passes. Nothing is listed: that is the founder's call.
- **A holder's machine opens its own GLM-5.2 seats** (`node/src/seat/open.ts`). `quorum seat` on a node of model 1 gets the list of prints from quorumchamber.com/glm-5.2.prints (614 KB, refused unless it folds to the root on chain), reads and packs each seat it holds, keeps it on disk and serves it. More seats than 70% of memory are refused before anything is read.

- **The live path, end to end on a small copy** (`node/src/glm/live.ts`, `node/src/floor/pool.ts`). The floor reads one token at a time, calls each picked expert at the machine that holds its seat over HTTP, pays by signed voucher and asks some answers of a second holder. Three machines holding a few seats each say the same twelve tokens as one machine holding all of them; one that starts lying mid-sentence is caught, never paid again, and the sentence does not change. The paying and checking is now one class for every model. Tested on the random GlmMoeDsa model from `glm-tiny`, not on GLM-5.2's weights.

Next: the first word through every layer (`glm-word`), then the floor's own 18B weights at 4 bits so that one ordinary server can hold them, which is what a live GLM-5.2 needs and what gives these seats calls. Listing can happen any time after `quorum` 0.1.5 is on npm.
