<p align="center">
  <a href="https://quorumchamber.com"><img src="web/public/readme/hero.gif" width="100%" alt="Quorum. A night Earth with packets leaving one floor for seats around the planet."></a>
</p>

# Quorum

**GLM-5.2 doesn't fit on your laptop. It fits on all of ours.**

Quorum cuts one open mixture-of-experts model into **seats**, one per routed expert, and spreads them across the computers of the people who hold $QRM on Solana. GLM-5.2 has 75 expert layers of 256 experts, so it becomes 19,200 seats of about 20 MB each at 4 bits. Whoever asks keeps the words, the context and the routing on their own machine, the **floor**. Holders keep the experts in memory, answer the vectors sent to them, and are paid in USDC by a Solana program that keeps no share.

[Website](https://quorumchamber.com) · [Live chamber](https://quorumchamber.com/live/) · [Take a seat](https://quorumchamber.com/seat/) · [Mechanism](docs/MECHANISM.md) · [npm](https://www.npmjs.com/package/quorumchamber) · [Program](https://explorer.solana.com/address/GhCsXjfVD7nZdTnwYTYBMG2LpvATy7i6Ht1e5NVWr5jK)

## Try it in one line

```bash
npx quorumchamber                      # your computer takes a seat in the live model, no wallet
npx quorumchamber ask "why is the sky blue"
npx quorumchamber ask --home "draft a reply to my landlord"    # your words stay on this computer, the seats get numbers
npx quorumchamber ask --glm "why do big open models use experts?"    # GLM-4.7-Flash, 2,944 seats, and how many it called
npx quorumchamber onchain                    # the program, its upgrade key and every model root, read from Solana here
npx quorumchamber ask --pay "what is 17 times 23" --wallet id.json    # one answer for a cent of USDC
claude mcp add quorum -- npx -y quorumchamber mcp --wallet ~/quorum-agent.json
npx quorumchamber join --model 1             # hold seats of GLM-5.2 on this machine
```

Node.js 22 or newer, on macOS, Linux and Windows. The package is about 1 MB and brings nothing else along. Every command is in [node/README.md](node/README.md).

Any OpenAI-style client can ask the same model for free:

```bash
curl https://quorumchamber.com/v1/chat/completions \
  -H 'content-type: application/json' \
  -d '{"messages":[{"role":"user","content":"Write two lines about the sea"}]}'
```

The reply carries a `quorum` block: which seats were called, how many of those calls were worked out a second time on another machine, and whether they matched to the byte.

GLM-4.7-Flash answers at `https://quorumchamber.com/glm/v1` the same way, with OpenAI's `tools` and `tool_choice` for function calls and JSON schemas in `response_format`. OpenAI's own libraries and Vercel's AI SDK run their tool loops against it with nothing changed but the base URL:

```js
import OpenAI from 'openai';

const glm = new OpenAI({ baseURL: 'https://quorumchamber.com/glm/v1', apiKey: 'none' });
const reply = await glm.chat.completions.create({
  model: 'GLM-4.7-Flash',
  messages: [{ role: 'user', content: 'Do I need a coat in Oslo today?' }],
  tools: [{ type: 'function', function: { name: 'get_weather', parameters: {
    type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } } }],
});
console.log(reply.choices[0].message.tool_calls);   // get_weather {"city":"Oslo"}
```

It runs on one server of ours for now; seats that holders claim aren't sent its calls yet. More examples are at [quorumchamber.com/glm-4-7-flash](https://quorumchamber.com/glm-4-7-flash/).

## What runs today

| Model | Seats | State |
|---|---|---|
| OLMoE 7B (Allen Institute for AI, Apache-2.0) | 1,024 | Answers at [quorumchamber.com/live](https://quorumchamber.com/live/) from six machines. Listed on mainnet and open to claim |
| toy-moe-80 | 80 | Seeded practice model for the payment and checking path |
| GLM-5.2 (Z.ai) | 19,200 | Listed on mainnet with the Merkle root of its weights and open to claim since December 31, 2026. A seat reads about 75 MB of the model's own files, keeps 20 MB and is checked against that root. No floor calls them yet: calls, and pay for them, start with the seat runtime in [docs/COLIBRI.md](docs/COLIBRI.md) |
| GLM-4.7-Flash (Z.ai) | 2,944 | Listed on mainnet with the root of its weights and open to claim, held ahead the same way |

## How it works

- **Seats are for holders.** The program reads each node wallet's token balance when seats are claimed and again on every payout. No lock and no slashing: sell below your seats and they stop paying until you buy back.
- **The front bench.** The most-called 5% of seats are reserved for wallets holding 0.1% of supply. Calls on a shared seat split by holdings.
- **One tab, many seats.** A user deposits USDC once. A session key signs a 120-byte **tally** for each seat, and each seat redeems its own tally from the program.
- **Or one cent.** A single answer can be bought over x402 at `/pay/v1/chat/completions`. The words are sealed with sha256 first, then one Solana transaction moves a cent of USDC and sends 90% of it to up to eight holder wallets whose seats checked that answer.
- **Exact answers.** Outputs are summed in a fixed order, so the chamber matches one machine bit for bit. New seats are on probation, answers are cross-checked at random, and a seat that lies is settled against the Merkle root of the weights, dropped, and every token it touched is recomputed.
- **The program keeps nothing.** It has no fee field and no third recipient.

```
  your machine · the floor                      holders' machines · the seats
  words, attention, routing   ── vector ───►    experts held in memory
                              ◄── answer ───
            │                                               │
            │ signs tallies                                 │ redeems tallies
            ▼                                               ▼
  ┌───────────────────────────── Solana program ──────────────────────────────┐
  │   tab vaults in USDC   ·   which node holds which seats   ·   payouts     │
  └───────────────────────────────────────────────────────────────────────────┘
```

Account by account, with what the admin can and cannot change: [docs/MECHANISM.md](docs/MECHANISM.md).

## Repository

| Path | What |
|---|---|
| `program/` | Anchor 1.2 program `quorum` (`GhCsXjfVD7nZdTnwYTYBMG2LpvATy7i6Ht1e5NVWr5jK`, SBPF v3) with LiteSVM tests |
| `node/` | The `quorumchamber` package: CLI `quorum`, seat server, floor, relay, MCP servers, the seat kernels and the local-validator rehearsal |
| `web/` | quorumchamber.com, a Next.js static export: a toy chamber in the browser, seats held from a tab, prints checked against the root on chain |
| `onchain/` | One GLM-5.2 expert call worked out inside a Solana program in 104 transactions, compared with a seat's own kernel |
| `tale/` | A tiny mixture-of-experts fairy-tale writer whose every sum happens inside one Solana program |
| `docs/` | The mechanism, the GLM-5.2 seat runtime plan, and the measured prints and roots for each model |

## Build and test

```bash
# program
cd program && anchor build --arch v3 && cargo test -p quorum

# node: unit tests, then the whole chamber on a local validator (127.0.0.1 only)
cd node && pnpm install && pnpm test && pnpm rehearse

# site
cd web && pnpm install && pnpm run data && pnpm dev
```

To watch a laptop close in the middle of an answer, with nothing downloaded and no validator:

```bash
cd node && pnpm install && npx tsx devtools/laptops.ts
```

It runs the same server and pool that answer GLM-4.7-Flash on a small copy of GLM-5.2's architecture (`node/test/fixtures/glm-tiny`, 688 KB), with real seat servers over HTTP. Two laptops hold the same seats and one is shut after the third word: the other finishes, with the fingerprint of the run where nobody left. Then a laptop falls asleep with its line open: it is waited for once, 3 s plus 20 ms for each result it owes, its calls go to the server's own copy, and it rests a minute.

`pnpm rehearse` starts `solana-test-validator`, deploys the program, mints a token and USDC, runs six seat servers and one user, and writes `node/rehearsal/rehearsal.json`: three prompts bit-identical to one machine, a lying seat caught and paid nothing, a seat that sold its tokens refused by the program, and a tab that balances to the unit.

## Not claimed

- Not encrypted. A seat sees the vectors sent to it. The text, the tokens and the conversation stay on the floor.
- Not faster than a hosted API. Faster than one laptop streaming a model from disk, with no 400 GB download and no account.
- GLM-5.2 is not served yet. Its seats are open to claim and held ahead; it answers when its seat runtime ships.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
