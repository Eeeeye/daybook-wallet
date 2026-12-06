# Building a readable Uniswap transaction receipt

Daybook answers a question a wallet owner sees after a swap. Some tokens left and other tokens arrived. Which part counts toward money received? In the example below the answer is zero, even though the wallet received WBTC.

[Live factory check](https://eeeeye.github.io/daybook-wallet/?lang=en&view=real&proof=pool) · [Product walkthrough](https://eeeeye.github.io/daybook-wallet/watch.html) · [Implementation](src/ledger.mjs)

## What helped

The v3 subgraph guide gives a specific transaction hash. That made it possible to compare our parser against a public execution that another developer or judge can independently revisit. The wallet sent 0.25 ETH, received 0.01713487 WBTC, and paid 0.00930825 ETH in network fees. The swap came from the 0.05% WBTC/WETH pool at `0x4585fe77225b41b697c938b018e2ac67ac5a20c0`. [Official query example](https://developers.uniswap.org/docs/ecosystem/subgraphs/guides/v3-query-examples) · [Full receipt on Etherscan](https://etherscan.io/tx/0x000007e1111cbd97f74cfc6eea2879a5b02020f26960ac06f4af0f9395372b64)

Deterministic pool addresses let a read-only client check a pool against a known factory locally. Our regression test changes the emitting contract while preserving the event data. The journal no longer labels the resulting entry a Uniswap exchange.

For an independent check we queried the mainnet v3 factory’s `getPool(WBTC, WETH, 500)` at block 12,992,661. It returned the address that emitted the Swap event in the original receipt. The public demo repeats that query on demand and links the factory, pool and execution block. Requests to a node without historical state can fail even when the receipt is available. The interface distinguishes an unavailable archive from a conflicting pool result. [Uniswap v3 factory](https://etherscan.io/address/0x1f98431c8ad98523631ae4a59f267346ea31f984) · [WBTC/WETH pool](https://etherscan.io/address/0x4585fe77225b41b697c938b018e2ac67ac5a20c0) · [Execution block](https://etherscan.io/block/12992661)

## Where implementation took time

In a second mainnet case we checked the USDC contract’s historical balances on either side of the trade as well as the v2 factory at execution. The balance fell by 410.967581 USDC, all of it transferred directly to the verified pair. The wallet received 0.290171900489845118 WETH. Checking other USDC transfers in that block let us reconcile the whole difference. A factory match alone could not rule out a separate payment in the same transaction. [Downloaded report](evidence/uniswap/mainnet-usdc-balance.json)

The wallet supplied native ETH while the pool dealt in WETH. Following the wallet's ETH movement, the router's wrapping operation and the pool's token transfers was necessary to explain the user's outcome. Reading only the pool event gives the pool's perspective. Reading only incoming wallet transfers counts a conversion as income. The explorer and RPC provide different pieces of this evidence.

Address-history indexes can also lead to large token distributions. Paginating every token transfer delayed importing an ordinary recipient's wallet. We now use the complete RPC receipt log set and request token metadata separately. That removed an observed failure when we opened the example trader's public wallet history.

## What would improve the developer experience

We would use a documented historical example that starts with a transaction hash and a wallet address, then derives the wallet's input, output, native wrapping, authenticated pool and gas. A paired fixture containing the raw logs and expected integer amounts would let wallet developers replay the same result without an indexer. Useful follow-ups would cover a refund and a multi-hop execution.

On December 6 we opened a second mainnet transaction from a fresh browser. This wallet exchanged 410.967581 USDC for 0.290171900489845118 WETH. The v2 factory’s `getPair` at block 26,570,512 returned the USDC/WETH pair that emitted the Swap. Both versions of the protocol now have a downloadable report from the same live workflow. [Open the v2 transaction in Daybook](https://eeeeye.github.io/daybook-wallet/?lang=en&view=tx-1-0x71fcb9a32527ecc97f76b578fd9da8e4259a1e7c0b26c00418dc8c5be63dda7e-0x6356331182c8c97268b4618deac455d38e5dcd8d&review=1) · [v2 report](evidence/uniswap/mainnet-v2.json) · [v3 report](evidence/uniswap/mainnet-v3.json)

Daybook reads completed transactions from Uniswap v2 and v3 pools.
