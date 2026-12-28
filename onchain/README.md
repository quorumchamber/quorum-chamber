# One GLM-5.2 expert call inside a Solana program

A bench on a test validator. Nothing here is deployed, and the weights are made up at GLM-5.2's exact size.

```bash
cargo-build-sbf --arch v3
cd ../node && npx tsx devtools/onchain.ts --out ../onchain/proof/run.json
```

The seat's 20 MB sits in three read-only accounts as it is packed. The call runs in 104 transactions, and the 24,576 bytes that come out are compared with what a seat's own kernel gives.

## Who was right

Two builds: the bench above, and the referee alone (32 KB), which is the file the site runs and the one that would go on chain.

`src/judge.rs` settles two different answers to one call by doing a single number of it over. The disputes of `node/devtools/referee.ts` run on the validator, and `node/test/dispute.test.ts` runs the same program file through the site's own small SBPF machine (`web/src/lib/sbpf.ts`) and expects the same compute units. After a rebuild:

```bash
cargo-build-sbf --arch v3 --no-default-features --sbf-out-dir target/court
cp target/court/quorum_expert.so ../web/public/referee.so
cd ../node && npx tsx devtools/referee.ts --out ../onchain/proof/disputes.json && node --import tsx --test test/dispute.test.ts
```

The main network takes SBPF v3 and nothing older, so both are built for it. `cd ../node && npx tsx devtools/court.ts rehearse` puts the referee up on a validator of our own the way it would go up there, runs one dispute and closes it; `cost` asks a real chain for the deposits. Going up for real, only with the founder's yes:

```bash
solana program deploy target/court/quorum_expert.so --program-id <new key> --keypair <wallet> --with-compute-unit-price 20000 --use-rpc
cd ../node && npx tsx devtools/court.ts dispute --program <address> --wallet <wallet> --yes
```

Create a dispute's account and open it in one transaction: an account that is made and not yet opened can be opened by anybody, who could then close it for the deposit.

Anybody can try to fool it at quorumchamber.com/cheat.

