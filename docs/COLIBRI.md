# The GLM-5.2 seat runtime: plan

Status: **plan**. The toy chamber (node/, 80 seats) runs end to end today. Serving GLM-5.2 needs the real weights, which are not downloaded or run on the development machine where this repo was started (company machine policy). The work below happens on the founder's machine or a rented server.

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
