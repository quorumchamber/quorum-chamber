# One GLM-5.2 expert call inside a Solana program

A bench on a test validator. Nothing here is deployed, and the weights are made up at GLM-5.2's exact size.

```bash
cargo-build-sbf --arch v2
cd ../node && npx tsx devtools/onchain.ts --out ../onchain/proof/run.json
```

The seat's 20 MB sits in three read-only accounts as it is packed. The call runs in 104 transactions, and the 24,576 bytes that come out are compared with what a seat's own kernel gives.

## Who was right

`src/judge.rs` settles two different answers to one call by doing a single number of it over. The disputes of `node/devtools/referee.ts` run on the validator, and `node/test/dispute.test.ts` runs the same program file through the site's own small SBPF machine (`web/src/lib/sbpf.ts`) and expects the same compute units. After a rebuild:

```bash
cp target/deploy/quorum_expert.so ../web/public/referee.so
cd ../node && npx tsx devtools/referee.ts --out ../onchain/proof/disputes.json && node --import tsx --test test/dispute.test.ts
```

Anybody can try to fool it at quorumchamber.com/cheat.

