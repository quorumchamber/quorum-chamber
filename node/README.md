# quorumchamber

The `quorum` command line. Quorum splits one mixture-of-experts model into seats, one expert per seat. Holder machines serve the seats. Floors call them, layer by layer, and pay for every call in USDC from a tab on Solana.

Site and guide: https://quorumchamber.com/seat

## Install

Node 22 or newer.

```bash
npm install -g quorumchamber
quorum --help
```

## What runs today

| Model | Seats | State |
|-------|-------|-------|
| 2 · `toy-moe-80` | 80 | Listed on Solana mainnet and open to claim. A small test model that runs the whole path: tabs, signed tallies, payouts and wrong-answer checks |
| 1 · GLM-5.2 | 19,200 | Not listed yet. This version serves the toy chamber only |

## Hold seats in the toy chamber

```bash
solana-keygen new -o node.json                       # the node key signs on this machine
# send node.json's address a little SOL for the fee on each payout

quorum claim --model 2 --seats 0-79 --wallet id.json --node-key node.json
quorum seat  --model 2 --authority <your wallet address> --node-key node.json
```

- Your wallet signs once, to claim. Payouts go to that wallet's own USDC account.
- With no `--endpoint`, your seats get an address on the relay at `relay.quorumchamber.com` and the seat connects out to it, so you need no open port. The relay passes calls and cannot take payouts, because tallies name your node and the program pays your wallet.
- A machine with its own public HTTPS address can use `--endpoint https://…` instead, then `quorum seat … --host 0.0.0.0 --port <port>`.
- `quorum atlas --model 2` shows every node and the seats it holds.

## RPC

Every command uses `--rpc` or `QUORUM_RPC`, else the public mainnet endpoint. A seat reads the chain when it starts and when calls arrive, keeps each answer for 30 seconds or more, reads nothing while idle, and spends at most 60 RPC requests a minute (`--rpc-budget`). `GET /v1/seat` shows how many it has made.

## License

Apache-2.0
