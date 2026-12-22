# Quorum

GLM-5.2 doesn't fit on your laptop. It fits on all of ours.

Quorum splits one open mixture-of-experts model into **seats**, one per routed expert, and spreads them across the machines of the people who hold the token. GLM-5.2 has 75 expert layers of 256 experts: 19,200 seats of about 20 MB each. The person asking keeps the words, the context and the routing on their own machine (the **floor**); holders keep the experts in memory and are paid in USDC on Solana every time one is called.

- **Seats are for holders.** A Solana program reads each node wallet's token balance when seats are claimed and again on every payout. No lock, no slashing; sell below your seats and they stop paying until you buy back.
- **The front bench.** The busiest 5% of seats are reserved for wallets holding 0.1% of supply. Calls on a shared seat split by holdings.
- **One tab, many seats.** A user deposits USDC once; a session key signs a 120-byte **tally** for each seat, and each seat redeems its own tally from the program.
- **Exact answers.** Outputs are summed in a fixed order, so the chamber matches one machine bit for bit. New seats are on probation, answers are cross-checked at random, a liar is settled against the Merkle root of the weights, dropped, and the floor recomputes every token it touched.
- **The program keeps nothing.** It has no fee field.

How it works, in full: [docs/MECHANISM.md](docs/MECHANISM.md).

## Layout

| Path | What |
|---|---|
| `program/` | Anchor 1.2 program `quorum` (`GhCsXjfVD7nZdTnwYTYBMG2LpvATy7i6Ht1e5NVWr5jK`), LiteSVM tests |
| `node/` | TypeScript client, seat server, floor, CLI `quorum`, a seeded toy MoE (80 seats) and the local-validator rehearsal |
| `web/` | The site: Next.js static export, runs the toy chamber in the browser and verifies a real rehearsal tally with WebCrypto |
| `docs/` | Mechanism, the GLM-5.2 seat runtime plan ([COLIBRI.md](docs/COLIBRI.md)), design notes |

## Run it

```sh
# program
cd program && anchor build --arch v3 && cargo test -p quorum

# node: unit tests, then the whole chamber on a local validator (127.0.0.1 only)
cd node && pnpm install && pnpm test && pnpm rehearse

# site
cd web && pnpm install && pnpm run data && pnpm dev
```

`pnpm rehearse` starts `solana-test-validator`, deploys the program, mints a token and USDC, runs six seat servers and one user, and writes `node/rehearsal/rehearsal.json`: three prompts bit-identical to one machine, a lying seat caught and paid nothing, a seat that sold its tokens refused by the program, and a tab that balances to the unit.

## Status

The toy chamber runs end to end today. Serving GLM-5.2 needs the seat runtime in [docs/COLIBRI.md](docs/COLIBRI.md), a fork of Colibri that adds one more place an expert can live: another holder's memory. Speeds on this page are calculated from published figures until live seats are measured.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
