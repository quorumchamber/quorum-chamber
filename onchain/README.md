# One GLM-5.2 expert call inside a Solana program

A bench on a test validator. Nothing here is deployed, and the weights are made up at GLM-5.2's exact size.

```bash
cargo-build-sbf --arch v2
cd ../node && npx tsx devtools/onchain.ts --out ../onchain/proof/run.json
```

The seat's 20 MB sits in three read-only accounts as it is packed. The call runs in 104 transactions, and the 24,576 bytes that come out are compared with what a seat's own kernel gives.

