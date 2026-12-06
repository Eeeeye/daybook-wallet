# Daybook

Daybook turns public wallet activity into a personal statement. Open a transaction and see who paid, which assets moved, how much gas your wallet paid, and what evidence supports a payment's purpose. Open a wallet to see its recent activity grouped by month, with separate totals for each currency.

[Try Daybook in English](https://eeeeye.github.io/daybook-wallet/?lang=en) · [中文试玩](https://eeeeye.github.io/daybook-wallet/?lang=zh) · [Watch the walkthrough](https://eeeeye.github.io/daybook-wallet/watch.html)

## Take it for a spin

1. In **Example wallet**, open the 1,240 USDC Aster Studio receipt. Its signed payment advice lists 1,100 USDC for work and 140 for travel. Open the signature check and edit the memo to see what happens.
2. Ask **“Was the 80 USDC my salary?”** in **Statement summary & questions**. The transaction initially proves only that money arrived. Choose **Find payment details**. A second sender's signed receipt identifies the 80 as train fare. The same answer updates, reimbursements rise to 220, and work income stays at 1,100. [Try the question](https://eeeeye.github.io/daybook-wallet/?lang=en&view=example&ask=deposit)
3. Choose **Find a payment from a receipt** and try the train receipt. You can paste your own excerpt containing an exact token amount, plus a UTC date or hash. Daybook shows every match in the loaded entries and lets you decide which one to annotate.
4. Open the real Ethereum trade and expand **Transaction evidence**. The wallet exchanged 0.25 ETH for 0.01713487 WBTC and paid 0.00930825 ETH in gas. Its incoming-payment total is zero. **Recheck on chain** reads it again from public services. [Open this trade in Daybook](https://eeeeye.github.io/daybook-wallet/?lang=en&view=real) · [Ethereum transaction](https://etherscan.io/tx/0x000007e1111cbd97f74cfc6eea2879a5b02020f26960ac06f4af0f9395372b64)
5. Choose **Open wallet or transaction**. Try an Ethereum or Sepolia address, an ENS name, or a confirmed transaction hash. For an ENS-only check, enter the public ENS integration-test name `ur.integration-tests.eth` and click **Verify this ENS name**. You can open wallet history separately.

## How the journal reaches a decision

The reconciliation assistant is deterministic. Its inputs are public movements, authenticated pool addresses and payer signatures. An ordinary transfer carries an amount, an asset and addresses. Working income or reimbursement requires additional evidence. A personal note records the user's own interpretation.

The question box uses a small bilingual example-based classifier in the browser to select an accounting query. It retrieves matching entries and calculates the answer from their evidence. Ask how much USDC came in to see token-specific receipts, or ask about work income to see payments with that purpose recorded. An exact amount and currency can narrow the question to one receipt. Multiple matches are presented for review. The user's question stays in the browser. [Question model and accounting tools](src/questions.mjs)

- **Movements.** The reader reconciles ERC-20 events, WETH wrap/unwrap events and native ETH transfers from the selected wallet's perspective. Amounts use integer arithmetic throughout. Gas is separate. Complex or incomplete activity is displayed with the evidence available. Marking a transfer between your own wallets excludes it from both payment totals.
- **ENS.** Daybook calls the ENS DAO Universal Resolver at a pinned block on the selected chain. Opening a name reads its address record. Naming an address checks the primary name against its forward record. The assistant can follow an issuer's ENSIP-26 `agent-endpoint[web]` record to a receipt directory. [ENS Universal Resolver](https://docs.ens.domains/resolvers/universal/) · [ENSIP-26 agent text records](https://docs.ens.domains/ensip/26/)
- **Signed purpose.** A cooperating payer can publish an HTTPS service card containing its ENS `name` and a Daybook-specific `daybook.receipts` directory on that origin. A file named after the transaction hash contains `{ message, signature }`. Daybook checks the EIP-712 signature, chain, transaction, recipient, token, transferred amount and two line items. A missing or conflicting document leaves the transfer open for review. [Receipt search](src/reader.mjs) · [Signing schema](src/advice.mjs)
- **Uniswap.** A verified exchange must include a swap event from a pool whose address is independently derived from the chain's official v2 or v3 factory, and wallet movements connected to the pool. The product reconstructs historical execution from the receipt. [Pool and wallet accounting](src/ledger.mjs) · [Uniswap's published example transaction](https://developers.uniswap.org/docs/ecosystem/subgraphs/guides/v3-query-examples) · [Developer feedback](FEEDBACK.md)

## Data and scope

The six-entry example, the two payers and their receipts are fictional. Their signatures are checked in the browser. The real-trade workspace contains a public Ethereum receipt and supports live refresh. The ENS lookup is live. The project's example issuers have no on-chain registration. Real issuer discovery supports a single-token ERC-20 payment with one sending address and a compatible directory published by that payer. A forward-confirmed ENS name identifies the address that currently controls the record. Payment purpose needs separate evidence.

Wallet import reads up to six recent transactions returned by the address transaction and token-transfer indexes. A public wallet or transaction link opens from fresh browser storage and shows only its public chain data. Local notes and recovered documents stay in this browser. Public RPC and Blockscout are used for live reads. A user-initiated issuer search sends the public transaction hash to the service advertised by the payer. Summary totals cover loaded entries, in their own units. Native-only internal transfers may fall outside the two address indexes. Some off-chain ENS resolvers require CCIP Read and may be unavailable.

## Run and verify

Use Node 22.12+ or 24, pnpm, and a local Chrome installation for the browser tests.

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm test
pnpm run test:browser
pnpm run test:live
python3 -m http.server 4173 --directory docs
```

Open `http://localhost:4173/`. The browser suite exercises English and Chinese, light and dark appearance, and narrow and wide layouts. The live suite checks ENS, a real swap, a new browser opening a shared link, and a public wallet history. Both browser suites accept a site URL as their last argument. Set `CHROME_PATH` to use another Chromium executable. The generated site in `docs/` is self-contained for the sample and archived trade. Live lookups need network access.

Daybook is a new project for Agentic Markets. It reads public data without connecting a wallet. [MIT license](LICENSE)
