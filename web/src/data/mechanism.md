# How Quorum works

Quorum seats one open mixture-of-experts model across many machines. The person asking keeps the words, the context and the routing on their own machine. Token holders keep the experts in memory and are paid in USDC every time one of their experts is called. The rules that decide who may hold a seat, and who gets paid, live in a Solana program. This page describes that design. Today a smaller model answers from six machines run by the team, the team pays for the calls holders check, at most $1 a day for everybody together, and no holder has been paid yet.

The first model is **GLM-5.2**: 744B parameters, 78 layers, 256 routed experts per expert layer, 8 called per token.

## 1. The model, cut along its natural seams

A mixture-of-experts model already works in pieces. For every token, in every expert layer, a small gate picks 8 of 256 experts, sends them the token's hidden vector, and adds their answers back together. The other 248 experts sit idle for that token.

GLM-5.2 (from its published config):

| | |
|---|---|
| Layers | 78 (the first 3 dense, then 75 expert layers) |
| Routed experts per expert layer | 256, plus 1 shared expert |
| Experts called per token, per layer | 8 |
| Hidden size | 6,144 |
| Expert size | 3 × 6,144 × 2,048 = 37.7M parameters, about 20 MB at 4-bit |
| Routed experts in total | 75 × 256 = **19,200** |
| All routed experts at 4-bit | about 385 GB |

Quorum gives each routed expert a **seat**: seat `s` is layer `3 + ⌊s / 256⌋`, expert `s mod 256`. Everything that is not a routed expert (embeddings, attention, the shared experts, the gates, the output head: 17.3B weights, 18.5 GB with the 4-bit packing done twice so the gates pick the same experts) stays on the asking machine. We call that machine **the floor**.

<!-- fig:cut -->

## 2. One token through the chamber

For each token the floor runs the dense layers itself. At each of the 75 expert layers it:

1. runs the gate locally and gets 8 seats and their weights,
2. sends the layer's normalised hidden vector (6,144 numbers, 12 KB at fp16) to a holder of each of those seats,
3. receives each expert's output (another 12 KB),
4. adds the outputs in seat order with the gate's weights, and goes on to the next layer.

The words, the token ids, the attention cache and the conversation never leave the floor. What leaves is one hidden vector per called seat per layer. (A hidden vector is not the text, but it is not encrypted either: a seat sees the vectors sent to it.)

<!-- fig:token -->

**Same answer.** The weights are the same wherever they sit and the floor adds expert outputs in a fixed order, so the split model gives the same output as one machine holding everything. The rehearsal checks this bit for bit (§7).

**Speed, calculated.** A token makes 75 round trips, and the floor's own part takes 0.44 s on a MacBook Pro M4 (measured). At 20 ms per round trip that is about 1.9 s per token; at 50 ms, about 4.2 s. For comparison, Colibri on a 25 GB laptop streams the experts from disk at 10 to 20 s per token (its README: 0.05 to 0.1 tok/s cold). Big machines are still faster on their own (Colibri reports 1.83 tok/s on a 128 GB Ryzen AI Max+ 395), which is why big machines belong in the chamber as seat holders. These are calculations from published figures; network numbers are published after the first seats are live.

<!-- fig:speed -->

**Bandwidth.** Each layer sends one 12 KB vector to each called seat and gets one 12 KB answer back: at most 192 KB per layer, at most about 14 MB per generated token if all 8 experts sit on 8 different machines. Fewer machines per layer means less. Answers can drop to fp8 (6 KB) where the model tolerates it.

## 3. Seats are for holders

Anyone can list a machine (a **node**) for a model. A node claims seats by writing a bitmap of the seats it holds.

The program reads the node wallet's token balance:

- **when seats are claimed**: the wallet must hold `seat_unit` tokens per seat (1,000),
- **every time money moves to the node**: the same check, again.

Nothing is locked and nothing is slashed. The program reads the wallet. A wallet that sells below its seat count is refused payment for those seats until it holds enough again or gives seats back. Without the tokens a seat isn't paid, and that is checked on chain each time.

**Reaching a seat.** A node registers the HTTPS address floors use to call it. A machine with no public address, such as a laptop behind a home router, opens one connection out to a **relay** instead and is called at `<relay>/k/<node key>`. To take that path the node signs a fresh challenge with its node key, so no one else can answer for it. The relay passes the call and the reply and nothing else. Vouchers name the node and the program pays the node's own wallet, so a relay cannot take what a seat earns. Anyone can run a relay, and a node can move to another one or to its own address at any time.

**Front bench.** Routing is not uniform: some experts are called far more often than others. Quorum measures routing over a public prompt set and marks the most-called 5% of seats (960 for GLM-5.2) as the **front bench**. A node may sit on the front bench only if its wallet holds `front_min` (0.1% of supply). When several nodes hold the same seat, the floor splits that seat's calls between them in proportion to their holdings. Bigger holders get the busiest seats and the biggest share of the work on them.

**Holder rate.** A wallet that asks the chamber pays less when it holds the token: 0.1% of supply takes 20% off, 1% takes 35% off. The seat reads the payer's balance from chain and applies the rate itself.

<!-- fig:holders -->

**When laptops close.** Seats are held by people, and people shut their laptops. So a seat isn't one machine: any number of wallets can hold the same one, and when one of them goes quiet the floor asks the next instead of waiting. That turns the odds around. If half of all machines are off at a given moment, one holder to a seat leaves half the seats empty, and four to a seat leave one in sixteen.

A model can live with a few empty seats. We took seats away from the model behind our live chamber and asked it for 901 next words: it got 501 right with every seat filled, 473 with a tenth of them empty and 183 with half. We'd like nine seats in ten filled before GLM-5.2 opens, and we'll measure it the same way first. The [live chamber](/live/) has the buttons to try this yourself.

<!-- fig:asleep -->

**The map.** Every seat, the layer and expert it is, how often it is called, and the wallets that hold it are public on chain. The site draws it as a chamber.

## 4. Paying seats: one tab, many seats

A user opens one **tab**: a USDC deposit in a vault the program controls, plus a **session key** that stays on the user's machine. The wallet signs once, to open the tab. After that the session key signs a **tally** for each seat it uses: 120 bytes naming the tab, the node, the running total owed to that node, and a hash of the usage.

```
quorum/voucher/1 | tab (32) | node (32) | total, u64 LE (8) | usage hash (32)
```

A node keeps the highest tally from each tab and redeems it when it likes. The program checks the session key's ed25519 signature over exactly those bytes, checks the node still holds enough tokens for its seats, and pays the difference since its last redeem, straight to the node wallet's own token account. A tally for one node cannot pay another; a tally for one tab cannot draw on another. What a node has been paid is kept per tab, node and session key, so a tab reopened at the same address under a new key starts from zero and an old key's tallies never pay twice.

<!-- fig:tally -->

Seats run on short credit: a node answers up to a credit limit beyond the last tally it holds, then asks for the next one. The floor signs tallies only for calls it has already received, never ahead.

To leave, the user requests a close. Nodes keep a grace period (1 hour) to redeem their last tallies; after it, everything left in the vault goes back to the user. The program keeps no share of anything.

## 5. Keeping seats honest

A seat could answer with garbage to save memory. Three things make that a losing move:

- **The weights root.** The model's listing stores the Merkle root of all 19,200 expert weight blobs, in seat order. Anyone can fetch one expert's 20 MB and check it against the root.
- **Probation.** A seat's first answers to a floor are all checked against a second holder of the same seat before the floor pays it anything. After that, a share of calls are still checked at random.
- **Settling a disagreement.** When two holders disagree, the floor fetches that expert's weights, checks them against the root, computes the answer itself, and drops whichever holder was wrong. It never pays that node again, and it recomputes every token the bad seat touched, so the final answer is exact.

Experts the floor has checked stay in its cache, so every floor slowly becomes an auditor for the seats it uses most.

**Why two machines can be compared at all.** Computers usually add in fractions of 32 bits, and every addition rounds. Two machines that add the same numbers in a different order can end a hair apart, and nobody could tell a different processor from a cheat. A seat adds whole numbers instead: each weight is packed to four bits, each input to twelve, and the largest sum a row can reach still fits exactly. Nothing rounds, so an honest machine returns the same bytes on any processor, and one byte off is an answer to throw away.

<!-- fig:order -->

A graphics card is the hardest case, because its thousands of small cores finish in no fixed order. We run a full-size seat with made-up weights on one through the browser, and its answers are the processor's, byte for byte. [Run a seat](/seat/#try) does it on the machine you are reading this on. The node itself uses the processor for now.

<!-- fig:honest -->

## 6. What the program does, exactly

Program `GhCsXjfVD7nZdTnwYTYBMG2LpvATy7i6Ht1e5NVWr5jK` (Anchor 1.2, built for SBPF v3). Accounts:

| Account | Seeds | Holds |
|---|---|---|
| Config | `config` | admin, settlement mint (USDC), seat mint (the token, set once), seat unit, front-bench minimum, price, holder rate tiers, totals |
| Model | `model`, id | shape, weights root, front-bench bitmap, node and seat counts |
| Node | `node`, model, wallet | node key, endpoint, region, seat bitmap, seat and front-bench counts, totals paid |
| Tab | `tab`, payer, id | session key, deposit, paid, close time |
| Slip | `slip`, tab, node, session key | how much this tab, under this key, has paid this node |

<!-- fig:program -->

Instructions: `initialize` (upgrade authority only), `set_params` (bounded), `set_seat_mint` (once), `propose_admin` and `accept_admin` (two steps), `create_model`, `set_front`, `set_model_active`, `register_node`, `update_node`, `set_seats`, `open_tab`, `top_up`, `redeem`, `request_close`, `close_tab`, `close_slip`.

The network token can be a classic SPL token or a Token-2022 token; seats read the balance either way.

What the admin can change: the price, the minimum deposit, the close grace (10 minutes to 7 days), the seat unit, the front-bench minimum and the holder rate tiers (at most 50% off), all inside the bounds above; which seats are on the front bench; and whether a model takes new nodes. Raising the seat unit makes every node hold more to keep its seats paid, so changes to it are announced before they are made.

What the admin cannot do: pay a deposit to anyone. A deposit is only ever paid to a node for tallies the tab's own key signed, or returned to the payer when the tab closes. A model's weights root and shape are fixed when it is listed, and the network token is set once. The admin moves to a new key only when that key accepts.

The program is upgradeable while its upgrade authority holds it, like most programs at launch. The upgrade authority is shown on chain and on every explorer, and any change to it is announced before it is made.

## 7. Rehearsed on a local validator

`pnpm rehearse` runs the whole chamber on this machine only: the real program on `solana-test-validator`, real token accounts, six seat servers and one user, with a toy model (seeded random weights, 6 layers, 16 experts per layer, top-2: 80 seats). It checks:

1. three prompts give the same logits, bit for bit, split across the seats and on one machine,
2. a seat that answers wrong is caught on its first checked answer, dropped and paid nothing, and the answer is still exact,
3. a node that sells its tokens is refused payment by the program (`NotEnoughForSeats`) and paid again after buying back,
4. the tab's deposit equals what the nodes redeemed plus what is left in the vault, to the unit.

Program tests (LiteSVM, 17 + 2 unit) and node tests (14) cover the rest.

## 8. Not claimed

- Not encrypted: seats see the hidden vectors sent to them. The text, the tokens and the conversation stay on the floor.
- Not faster than a hosted API. Faster than one laptop streaming from disk, with no 429 GB download and no account.
- Live speed and routing statistics for GLM-5.2 are published from measured runs, never estimated as if measured.

## Changelog

| Date | Author | Description |
|---|---|---|
| 2026-12-10 | Quorum | §3 Reaching a seat: relay path for machines without a public address |
| 2026-12-23 | Quorum | §1 floor 10 GB → 18.5 GB (measured on the real weights), §2 speed now includes the floor's own 0.44 s |
| 2026-12-24 | Quorum | §5 why answers from different machines can be compared: whole-number sums, with a figure that adds one real neuron in any order |
| 2026-12-24 | Quorum | §5 a graphics card gives the same bytes; the seat page tries it on the reader's own |
| 2026-12-24 | Quorum | §3 when laptops close: several holders on a seat, what empty seats cost (measured on OLMoE), with a figure to try |
| 2026-12-27 | Quorum | Intro says what is running today: a smaller model on six team machines, the team pays, no holder has been paid yet |
