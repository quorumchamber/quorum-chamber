<p align="center">
  <a href="https://quorumchamber.com"><img src="https://quorumchamber.com/readme/hero.gif" width="100%" alt="Quorum. Big AI doesn't fit on your laptop. It fits on all of ours. A night Earth with packets leaving one floor for seats around the planet, and the counters of one token going through the layers."></a>
</p>

<h1 align="center">quorumchamber</h1>

<h3 align="center">One open AI model, seated across the machines of the people who hold it.</h3>

<p align="center">
  The command line for <a href="https://quorumchamber.com">Quorum</a>, AI inference settled on Solana.<br>
  Sit inside a live AI for a while with nothing at all, or claim its seats on Solana and serve them from your own machine.<br>
  The words stay on the machine that asks. The program keeps no share.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/quorumchamber"><img src="https://img.shields.io/npm/v/quorumchamber?style=for-the-badge&color=7c6cff&labelColor=05080e&label=npm" alt="npm version"></a>
  <a href="https://explorer.solana.com/address/GhCsXjfVD7nZdTnwYTYBMG2LpvATy7i6Ht1e5NVWr5jK"><img src="https://img.shields.io/badge/Solana-mainnet-3fe0a4?style=for-the-badge&labelColor=05080e" alt="On Solana mainnet"></a>
  <img src="https://img.shields.io/badge/settled%20in-USDC-4aa3ff?style=for-the-badge&labelColor=05080e" alt="Settled in USDC">
  <img src="https://img.shields.io/badge/program%20share-0%25-3fe0a4?style=for-the-badge&labelColor=05080e" alt="The program keeps 0%">
  <img src="https://img.shields.io/badge/license-Apache--2.0-c9d3e6?style=for-the-badge&labelColor=05080e" alt="Apache-2.0">
</p>

<p align="center">
  <a href="https://quorumchamber.com"><b>Website</b></a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="https://quorumchamber.com/seat/"><b>Take a seat</b></a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="https://quorumchamber.com/live/"><b>Live chamber</b></a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="https://quorumchamber.com/docs/"><b>Mechanism</b></a>&nbsp;&nbsp;·&nbsp;&nbsp;<a href="https://quorumchamber.com/atlas/"><b>Atlas</b></a>
</p>

---

## Sit inside a live AI

```bash
npx quorumchamber
```

It's one small package, under 300 KB, and nothing else comes along with it. Press Enter and your computer takes one of the 1,024 seats of OLMoE 7B, an open model that runs live at [quorumchamber.com/live](https://quorumchamber.com/live/). No wallet, no tokens, nothing to sign.

```
  Seat 402 of 1,024
  inside a live AI, reading A Christmas Carol

  Marley was dead: to begin with. There is no doubt whatever about that. The
  register of his burial was signed by the clergyman, the clerk, the undertaker

  212 calls answered, every one the same to the byte
  Ctrl+C to get up.
```

It reads the seat's weights out of the model maker's own files, 12.6 MB, and checks them against the root on Solana. Then the model reads a book out loud. Whenever a word calls your seat, your computer works out the answer, and the word lights up on your screen. Our own machines answer first, so nothing waits for you, and yours has to come to the same bytes.

A strong machine can take more: `npx quorumchamber sit --seats 8`, up to 32. You are only ever sent the book, never what somebody asked. Nothing is paid for this part.

## Install

```bash
npm install -g quorumchamber      # Node.js 22 or newer
quorum --help
```

Works on macOS, Linux and Windows. On Windows, type the commands in Command Prompt: PowerShell's default settings block tools installed with npm.

## Take a seat in a minute

Four models are open to claim on Solana mainnet. The one to start with is OLMoE 7B, the model that answers on [the live page](https://quorumchamber.com/live/): 1,024 seats. Our own machines answer first, then a share of the calls goes to holders of the same seats, who have to get the same bytes.

What that is worth today: a cent in USDC for every 5,000 calls. We pay for those calls ourselves, at most $1 a day for everybody together, and as of late December 2026 no holder has been paid yet.

Hold 1,000 $QRM for each seat in your wallet, then run one command on the machine that will stay on:

```bash
quorum join
```

```
this machine  <machine key>

open this where your wallet is, and claim its seats there:
https://quorumchamber.com/seat/?node=<machine key>&model=3#claim

waiting for the claim. Leave this running: it starts serving by itself.
claimed: 8 seats held by <your wallet>
seat 53: read and packed, matches the chain (1 of 8)
...
serving 8 seats through https://relay.quorumchamber.com
```

Open the link in the browser that has Phantom, Solflare or Backpack, or on your phone. The wallet signs once: that registers the machine, writes the seats and leaves the machine's key up to 0.01 SOL for payout fees. The wallet's own key is never on the serving machine. Your machine then reads each seat's weights from the model maker's own files, 12.6 MB a seat, checks them against the root on Solana and keeps 6.3 MB of each. After a restart, `quorum join` finds them on disk and goes straight back to serving.

### Seats of GLM-5.2, held ahead

```bash
quorum join --model 1
```

The same link and the same signature, for the big model. Each seat reads about 75 MB of GLM-5.2's own published files once, packs it to 20 MB and checks it against the root on Solana before it serves; a machine with 16 GB of memory holds a few hundred. No floor calls these seats yet. They are held ahead, and calls, with the pay for them, start when the floor for GLM-5.2 runs. `--model 4` holds GLM-4.7-Flash the same way, 5 MB a seat.

### With a wallet file

```bash
quorum claim --seats 0-7
quorum seat
```

```
made a node key in ~/.quorum/node.json
send <node key> a little SOL: it pays the fee on each payout
registered <node address> at https://relay.quorumchamber.com/k/<node key>
holding 8 seats of OLMoE-1B-7B-0125-Instruct

connecting to https://relay.quorumchamber.com
serving 8 seats through https://relay.quorumchamber.com
attached: floors reach this seat at https://relay.quorumchamber.com/k/<node key>
```

The seat then says when it is called, the first time at once and after that at most once a minute: `answered 1,204 calls; 5,310 calls in all`, with what they are worth once it comes to a millionth of a dollar.

`claim` uses the wallet the Solana command line already has, `~/.config/solana/id.json`, and makes a node key on first use. To name them yourself, or to serve on a machine that never sees the wallet:

```bash
quorum claim --seats 0-7 --wallet id.json --node-key node.json
quorum seat  --authority <your wallet address> --node-key node.json
```

Your wallet signs once, to claim, and can go back offline. The node key signs on the serving machine. Payouts land in your wallet's own USDC account, never anywhere else.

`quorum atlas --model 2` shows the chamber as the chain has it:

```
toy-moe-80: 80 seats, 0 on the front bench, 1 node
  633knKeZ      80 seats     0 front  seated  https://quorum-seed.onrender.com
covered: 80/80 (100.0%)
```

## Put a real piece of GLM-5.2 on your machine

GLM-5.2 is an open model: its weights are public. One command reads a single expert out of the published files, about 75 MB of the whole model, and makes it into a seat on your machine:

```bash
quorum expert
```

It packs the expert to 20 MB, asks it and the original the same random questions, and prints how close the answers are and how long a call takes on your processor. It also reads the number on Solana that all 19,200 seats add up to, and checks that yours is one of them. No wallet, nothing signed, nothing sent. Pick another with `quorum expert 10964`; seats are numbered 0 to 19,199.

GLM-5.2's seats are open to claim on Solana. This shows what one weighs and what your machine does with it before you hold any.

## What runs today

- **OLMoE 7B · model 3 · 1,024 seats.** Listed on mainnet and open to claim, and what every command uses unless `--model` says otherwise. 16 layers of 64 experts, 8 picked for each word. It answers on the live page, and a share of those calls is put to holders a second time.
- **toy-moe-80 · model 2 · 80 seats.** For practice, with `--model 2`. Seeded random weights: 6 layers, the first dense, 16 experts in each of the other five, top-2. Its words read as noise; it exists to run the payment and checking path end to end.
- **GLM-5.2 · model 1 · 19,200 seats.** Open to claim on mainnet since December 31, 2026. 744B parameters, 256 experts in each of 75 expert layers. `quorum join --model 1` holds them: each seat reads about 75 MB of the model's own files once, keeps 20 MB and is checked against the root on Solana before it serves. No floor calls these seats yet, so they are held ahead, and pay starts with the calls.
- **GLM-4.7-Flash · model 4 · 2,944 seats.** From GLM-5.2's maker, listed open on mainnet the same day. 46 expert layers of 64, 5 MB kept for each seat, held ahead the same way with `--model 4`.

A real model already runs split across machines at [quorumchamber.com/live](https://quorumchamber.com/live/): OLMoE, an open 7B mixture-of-experts model from the Allen Institute for AI, with its 1,024 experts spread over six team machines. Ask it anything. Each word lights the experts that wrote it, each machine's signed vouchers are checked again in your browser, and the floor checks a share of every machine's answers against its own copy.

<p align="center">
  <a href="https://quorumchamber.com/live/"><img src="https://quorumchamber.com/readme/live.jpg" width="100%" alt="The live chamber answering a short poem: a grid of 16 layers by 64 experts lit by the six seat machines that hold them, and a table of each machine's calls, signed vouchers and running total. 260 of 260 checked answers identical."></a>
</p>

## How a call is paid

- **One signature opens a tab.** `quorum tab open --deposit 1` locks USDC (the minimum is $1 today) in a vault only the program controls and makes a session key that stays on your machine.
- **Every call is a signed running total.** The session key signs a 120-byte tally for each node it uses: the tab, the node, the total owed so far and a hash of the usage. A seat answers a little credit ahead of the last tally, then waits for the next.
- **Seats redeem when they like.** Every 10 minutes by default, once at least a cent is owed, the node sends its highest tally. The program checks the signature and the node's holdings, then pays the difference since the last redeem.
- **A tally pays one node from one tab.** It cannot draw on another tab or pay another node, and an old session key's tallies never pay twice.
- **The rest comes back.** `quorum tab close --id <n> --wallet id.json` starts a one-hour grace for seats to redeem their last tallies; run it again after that, and what is left returns to your wallet.

## How seats stay honest

- **The weights root.** Each model's listing fixes the Merkle root of every expert's weights, in seat order. Anyone can fetch one expert and check it.
- **Probation.** A seat's first answers to a floor are checked against a second holder of the same seat before it is paid. After that, a share of calls is still checked at random.
- **Wrong is final.** When two holders disagree, the floor computes the expert itself from weights that match the root, drops whichever seat was wrong, never pays it again and recomputes every token it touched.

## Use your seats yourself

A seat is a share of the live model's day, and it is yours to use. `quorum key` prints a base URL and a key made from this machine's own key. The wallet signs nothing more and there is no account.

```bash
quorum key
```

Put both into any app that takes an OpenAI base URL. Chat completions and responses both work, and so do answers that fill in a JSON schema. Eight of the 1,024 seats are 6,750 tokens a day, and your apps go ahead of everybody without a seat. Past that they wait in the same line as everyone. The key works while the seats are open and for a day after they close.

`quorum key --friend` prints a link instead. Whoever opens it asks on the live page ahead of the line, without a wallet, on up to 2,000 tokens a day of your share (`--friend 5000` for more). It lasts a week. The link carries your machine's address, so anyone who has it can look up which wallet holds the seats.

## What the token does

A wallet holds $QRM for its seats, 1,000 for each, as set on chain today. The tokens stay in the wallet, and the program checks the balance at every claim and every payout. Sell below your seat count and those seats wait unpaid until you hold enough again. The most-called 5% of seats form the front bench, open to wallets holding 1,000,000 tokens; where several nodes hold one seat, its calls split by holdings.

## No open port needed

With no `--endpoint`, your seats get an address on the relay and `quorum seat` keeps one connection open out to it, so a laptop behind a home router can serve. The relay passes calls and nothing else: tallies name your node and the program pays your wallet, so it cannot take what your seats are owed. A machine with its own HTTPS address can skip it:

Seats answer only while their computer is awake. While it is plugged in and its lid is open, `join` and `seat` keep a Mac from falling asleep, and stop the moment they end. `--let-sleep` leaves it alone. On Windows and Linux, turn sleep off in the system's power settings.

```bash
quorum claim --model 2 --seats 0-79 --wallet id.json --node-key node.json \
  --endpoint https://seat.example.com
quorum seat --model 2 --authority <your wallet address> --node-key node.json \
  --host 0.0.0.0 --port 7401
```

Run `claim` again with a new `--endpoint` or `--relay` to move a node; only the address changes.

## Easy on your RPC

Every command reads `--rpc` or `QUORUM_RPC`, else the public mainnet endpoint. A seat reads the chain when it starts and when calls arrive, keeps each answer for 30 seconds or more, reads nothing while idle and spends at most 60 requests a minute (`--rpc-budget`). `GET /v1/seat` on your seat shows how many it has made. Redeeming skips the chain entirely when nothing is owed.

## Ask it something

```bash
npx quorumchamber ask "why is the sky blue"
npx quorumchamber ask "who signed it" < contract.txt
```

No wallet, no key. On a screen you see which of the 1,024 seats are called for every word. In a script you get the bare answer. A file or a pipe is read for the passages your question needs, up to a whole novel. The model on duty is a small open one, so check what matters.

## Ask a bigger open model

```bash
npx quorumchamber ask --glm "why do big open models use experts?"
```

GLM-4.7-Flash, an open GLM model of about 30 billion parameters cut into 2,944 seats, answers word by word. The last lines say how fast it went and how many of its seats the answer called, and on a wide enough screen a board of all 2,944 seats follows, a row of 64 for each of its 46 layers, lit brighter the more this answer used them. Every seat is worked out on one Quorum server for now. The same model is at `https://quorumchamber.com/glm/v1` for any OpenAI client, and on [quorumchamber.com/glm-4-7-flash](https://quorumchamber.com/glm-4-7-flash/) with its seats lit up.

## Keep your words at home

```bash
npx quorumchamber ask --home "draft a polite reply to my landlord about the broken heater"
```

The floor runs on your computer. Its own weights, the part of the model that reads words and writes them (953 MB, read once into `~/.quorum/floor`), do the reading here, and so does every word of the answer. The live floor is sent only what each layer hands its experts: rows of numbers, the same thing every seat is sent. Its seats answer with numbers, and this computer turns them into the next word. The answer is exactly the one a floor holding every seat itself would write.

## Buy an answer, settled on Solana

```bash
npx quorumchamber ask --pay "what is 17 times 23" --wallet id.json
```

The live model answers in full and the floor seals the words with a sha256 hash before any money moves. Then this signs one cent of USDC from the wallet you name: a single Solana transaction in which 90% goes to the holders whose seats checked that answer (up to eight wallets, by calls checked), the rest to Quorum, and the seal rides in the memo. The words come back with the transaction, and the command checks that they are the ones that were sealed. The floor pays the network fee, so the wallet needs USDC and no SOL, and it never signs for more than five cents.

The same door speaks x402 for any client: `https://quorumchamber.com/pay/v1/chat/completions`, OpenAI's chat format. In a browser: quorumchamber.com/settle.

## Let your agent buy answers

```bash
claude mcp add quorum -- npx -y quorumchamber mcp --wallet ~/quorum-agent.json
```

`quorum mcp` is an MCP server that runs on your computer, for Claude Code, Cursor or any agent that starts one. It gives the agent three tools: `ask_open_model`, which asks the live model for free; `ask_at_home`, which asks it the way `ask --home` does, with the question and the answer kept on your computer and only rows of numbers sent to the seats; and `buy_answer`, which buys one answer the way `ask --pay` does, a cent of USDC from the wallet you start it with, settled on Solana with the holders who checked it. Give the agent a wallet of its own with a few cents of USDC in it. The floor pays the network fee, and no answer can cost more than five cents.

In Cursor the same goes in `~/.cursor/mcp.json`:

```json
{ "mcpServers": { "quorum": { "command": "npx", "args": ["-y", "quorumchamber", "mcp", "--wallet", "/Users/you/quorum-agent.json"] } } }
```

To ask for free with nothing installed, point the agent at `https://quorumchamber.com/mcp` instead.

## Ask from your own tab

The other side of a seat is a floor: the machine that asks. It keeps the words, runs the attention and the routing itself, and sends each seat only the vector at that seat's layer.

```bash
quorum tab open --deposit 1 --wallet id.json
quorum ask "hello" --model 2 --tab <n> --wallet id.json --tokens 32
```

It prints the tokens, then each node that answered, how many calls it served, what it is owed and whether it was dropped.

## Ask your own manuals

The option you need is in a manual on this computer already. Name the tool and say what you want from it:

```bash
npx quorumchamber how tar extract into another folder
npx quorumchamber how docker run remove it when it exits
npx quorumchamber how npm install as a dev dependency
```

The manual and your question go to the live model, and nothing else does. The model may only pick one of the options, so it cannot make one up: what you read is the manual's own words, from the version you have installed. It can still pick the wrong one, which is why the next closest option stands under it. A tool without a manual is asked for its `--help`.

## How much of GLM-5.2 could this computer hold?

```bash
npx quorumchamber fits
npx quorumchamber fits 16,24,64
```

It draws all 19,200 experts of GLM-5.2, a dot for each, with this computer's share lit, and says how many like it could hold the whole model. When it holds only part, it also says how much of what each word needs would already be in memory: on a 24 GB laptop, 45%. That share is counted on the calls GLM-5.2 really made for two lines of a poem, as on [quorumchamber.com/poem](https://quorumchamber.com/poem/#warm). It is a sum over the size of your memory, counted as if all of it were free. Nothing is read, run or sent, and GLM-5.2's seats aren't open yet.

## Check GLM-5.2 against Solana yourself

```bash
npx quorumchamber check
npx quorumchamber check 7231
```

It reads the list of all 19,200 seat prints of GLM-5.2 (0.6 MB), folds them two at a time on this computer until one number is left, and reads the number GLM-5.2's account on Solana holds. If they match, every seat in the list is the one that was checked against the original weights: one bit off anywhere gives a different number. With a seat number it also shows which expert of which layer that seat is and walks its print up to the root in 15 hashes. No weights are read and nothing is signed. `--prints <file or url>` folds a list from somewhere else, since a wrong list can't come out right. With a seat number it also draws that seat's face in the terminal, the 256 lights of its print laid out as quorumchamber.com/atlas lays them, so you can hold your screen next to the site's and see it's the same seat.

## Could GLM-5.2 read your whole project at once?

```bash
cd your-project
npx quorumchamber repo
npx quorumchamber repo "how do I build it"
```

The first line counts every file git keeps in GLM-5.2's own tokens and draws them, folder by folder, inside the 1,048,576 it can read at once. The counting happens on your computer and sends nothing. It reads GLM's published list of tokens once, 0.7 MB, and keeps it in `~/.quorum`.

The second sends the README and the docs, not the code, to the live model, and shows the closest line next to the answer. The model that answers is a small one, not GLM-5.2, and it gets things wrong, so check what matters.

## Commands

| Command | Does |
|---|---|
| `quorum sit` | work inside the live model with no wallet (`--seats 8` for more than one, `--seat 402` for a certain one) |
| `quorum how <tool> <question>` | ask this computer's own manual of a tool, and get the option you need in the manual's words |
| `quorum fits [16,24]` | how much of GLM-5.2 this computer's memory could hold, or a few computers with so many GB |
| `quorum check [seat]` | fold all 19,200 of GLM-5.2's seat prints here and hold the result against the number on Solana |
| `quorum onchain` | Quorum's program, its upgrade key, its settings and every model's weights root, read from Solana by this computer in one request |
| `quorum repo [folder] [question]` | how much of what GLM-5.2 can read at once a folder of code takes, or an answer from its README and docs |
| `quorum atlas` | every node, the seats it holds, the front bench and how much of the model is covered |
| `quorum join` | wait for a browser wallet to claim seats for this machine, then serve them (`--authority` names the wallet) |
| `quorum claim` | register a node and claim seats (`--seats 0-7`, `--model`, `--wallet`, `--node-key`, `--endpoint` or `--relay`) |
| `quorum seat` | serve your seats, check tallies and redeem (`--authority`, `--node-key`, `--redeem-every 600`, `--rpc-budget 60`) |
| `quorum seats` | your node at a glance: seats held, seated or not, reachable or not, what it has been paid (`--authority`, `--model`) |
| `quorum key` | your own share of the live model: a base URL and a key for any app that speaks OpenAI's format |
| `quorum tab open \| close` | lock a USDC deposit for asking (`--deposit`, `--wallet`), or take back what is left (`--id`) |
| `quorum ask "<question>"` | ask the live model, or about a file with `< file`. With `--tab` and `--wallet` it asks the practice model and pays from your tab |
| `quorum ask --pay "<question>" --wallet id.json` | buy the answer for a cent of USDC, settled on Solana; 90% to the holders who checked it |
| `quorum mcp --wallet id.json` | an MCP server for Claude Code, Cursor or any agent: `ask_open_model` and `ask_at_home` for free, `buy_answer` for a cent |
| `quorum relay` | run your own relay for seats with no public address |

## How it fits together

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

Program `GhCsXjfVD7nZdTnwYTYBMG2LpvATy7i6Ht1e5NVWr5jK` (Anchor 1.2, SBPF v3). It holds tab deposits, records which seats each node holds and pays signed tallies. It has no fee and no third recipient. The full account list and what the admin can and cannot change are in the [mechanism](https://quorumchamber.com/docs/).

## Not claimed

- Not encrypted. A seat sees the vectors sent to it. The text, the tokens and the conversation stay on the floor.
- Not faster than a hosted API. Faster than one laptop streaming a model from disk, with no 429 GB download and no account.
- GLM-5.2 is not served by this version. Its seats open when the seat runtime for it ships.

## Links

- Website: https://quorumchamber.com
- Take a seat: https://quorumchamber.com/seat/
- Live chamber: https://quorumchamber.com/live/
- Mechanism: https://quorumchamber.com/docs/
- Program: https://explorer.solana.com/address/GhCsXjfVD7nZdTnwYTYBMG2LpvATy7i6Ht1e5NVWr5jK

## License

Apache-2.0. The parts of other people's packages that Quorum uses are in `dist/vendor`, with their licenses beside them.
