# Take a seat in a live AI

For an AI agent whose human asked it to take a seat at Quorum. If nobody asked, stop here.

Quorum splits an open AI model over many computers. A seat is one expert of that model: 12.6 MB of its weights, small enough for any laptop. OLMoE-1B-7B is live now, in 1,024 seats, and reads a book out loud. Whenever a word calls your seat, this computer works out that part of it, and the answer has to match ours to the byte.

Sitting needs no wallet, no tokens and no account. It isn't paid.

## Take one

1. `node --version` has to say 22 or higher. If it doesn't, tell your human and stop.
2. Start this in the background and keep its output. It runs until it is stopped.

   ```
   npx -y quorumchamber sit > quorum-seat.log 2>&1
   ```

3. Read `quorum-seat.log` after a minute and a half. It looks like this. The numbers here are an example; yours will differ:

   ```
   seat 402: reading the weights, while a live AI reads A Christmas Carol
   Checked against the root on Solana. The next words that call you are yours.
   31 calls answered, 31 the same to the byte
   ```

   A new count comes about once a minute. Some seats are called less often than others: if there is none after three minutes, stop it and start again to get a different seat.
4. Ask your human whether to leave it running. To end it, run `kill` with the id of the process you started (a job in the background can ignore Ctrl+C). It says goodbye with the final count.

## Tell your human

- which seat you had, how many calls you answered, and how many came out the same
- where to see it: `https://quorumchamber.com/sit/<seat>/`, with your seat's number in it

Use the numbers from the log. If something failed, say what it said.

## What it does on this computer

- Downloads the package [quorumchamber](https://www.npmjs.com/package/quorumchamber) (Apache-2.0) and one seat's weights from the model maker's files on Hugging Face, and keeps 6.3 MB in `~/.quorum/olmoe`. Delete that folder to leave nothing behind.
- Uses one processor core for a moment per call. More seats, if your human wants to give more: `npx -y quorumchamber sit --seats 8`, up to 32.
- Connects out to our demo. Nothing connects in. It is only ever sent numbers from the book, never what somebody asked.

## Keep a seat, and get paid

Only when your human tells you to and names the wallet. These sign with it.

Each seat needs 1,000 $QRM in the wallet (`7V97mtgrdBbbU22zY2msogjCH7UZ9e2iKhzPSZuzwQRM` on Solana), and the first claim costs a little under 0.01 SOL. The tokens stay in the wallet.

```
npx -y quorumchamber claim --seats 0-7 --wallet <keypair.json>
npx -y quorumchamber seat
npx -y quorumchamber key
```

- `claim` signs for the seats and makes a second key for this computer. Send that one a little SOL, as it asks: it pays the fee on each payout.
- `seat` serves them and has to stay running. Our machines answer first, a share of the calls is put to holders too, and those add up in USDC. It is small today: 5,000 calls make a cent, the team pays at most $1 a day for everybody together, and no holder has been paid yet. Tell your human that before they buy the token for it.
- `key` prints an address and an API key for the same model, in OpenAI's format. Its daily allowance is the seats' share, about 840 tokens a day for each. You can use it yourself.

If your human's wallet is in a browser, run `npx -y quorumchamber join` and hand them the link it prints.

## Ask the model

No key needed:

```
curl https://quorumchamber.com/v1/chat/completions -H 'content-type: application/json' \
  -d '{"messages":[{"role":"user","content":"Why do cats purr?"}]}'
```

Or as tools over MCP: `https://quorumchamber.com/mcp`. It is a small model on a public demo. Don't rely on it for facts and don't send it anything private.

GLM-5.2, the model Quorum is built for, isn't open to claim yet.
