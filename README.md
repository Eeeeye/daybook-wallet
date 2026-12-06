# Daybook

Daybook turns public wallet activity into a personal statement. Open a transaction and see who paid, which assets moved, how much gas your wallet paid, and what evidence supports a payment's purpose. Open a wallet to see its recent activity grouped by month, with separate totals for each currency.

[Check a real wallet statement](https://eeeeye.github.io/daybook-wallet/?lang=en&view=deposits&review=1) · [中文实账试玩](https://eeeeye.github.io/daybook-wallet/?lang=zh&view=deposits&review=1) · [Open the example wallet](https://eeeeye.github.io/daybook-wallet/?lang=en) · [First build timeline](#first-build-timeline)

[![Daybook compares two real deposits 24 seconds apart. One added 11.147528 USDC, and the other came from a different token contract.](docs/media/daybook-cover.png)](https://eeeeye.github.io/daybook-wallet/?lang=en&view=deposits&review=1)

On June 22 a public Ethereum wallet received two transfers 24 seconds apart. Both showed 11.147528 and both senders shortened to `0x5009…b01e`. Daybook shows the two full addresses, checks the issuing contracts and attributes exactly 11.147528 USDC to the wallet. Open the comparison to inspect the receipts or verify both against a live node. [Compare the deposits](https://eeeeye.github.io/daybook-wallet/?lang=en&view=deposits&compare=1) · [查看中文实账](https://eeeeye.github.io/daybook-wallet/?lang=zh&view=deposits&compare=1)

## Take it for a spin

Open this Ethereum wallet entry and select **Why did my USDC drop?** beside the debit. The statement already supplies the wallet and transaction. The first result shows what left, what came back and any external payment. Expand **How Daybook checked this** to inspect the two balances, the precise token amounts and the ENS and Uniswap sources. [Open the 410.967581 USDC debit](https://eeeeye.github.io/daybook-wallet/?lang=en&view=tx-1-0x71fcb9a32527ecc97f76b578fd9da8e4259a1e7c0b26c00418dc8c5be63dda7e-0x6356331182c8c97268b4618deac455d38e5dcd8d)

**Why did my USDC drop?** Enter a wallet and a transaction, or choose the real 410.967581 USDC example. Daybook resolves `daybook-journal.eth` on Sepolia and opens the reconciliation action published by that name. The action reads native USDC balances on Ethereum mainnet at the previous and execution blocks. It separates other transfers in the same block and checks the actual swap event and pool against the original Uniswap factory. The downloadable report contains both networks and their evidence. A payer-issued receipt or a wallet connection is unnecessary. [Explain the real USDC change](https://eeeeye.github.io/daybook-wallet/balance.html?lang=en&example=1) · [查看中文入口](https://eeeeye.github.io/daybook-wallet/balance.html?lang=zh&example=1)

At block 26,570,512 the wallet went from **4,570.709526** to **4,159.741945 USDC**. The 410.967581 USDC went directly to a verified Uniswap v2 pool, which returned **0.290171900489845118 WETH**. This exchange contributed **0 USDC** to external payments. The wallet separately paid **0.000045529137261619 ETH** in gas. These balances bound one block. The action reports other transactions in that block and flags an unexplained difference or a mixed-purpose receipt. [Evidence downloaded from the public site](evidence/uniswap/mainnet-usdc-balance.json) · [Ethereum receipt](https://etherscan.io/tx/0x71fcb9a32527ecc97f76b578fd9da8e4259a1e7c0b26c00418dc8c5be63dda7e) · [Read-only action](src/balance.mjs)

In a public wallet, choose **Check this statement** and then **Run on-chain checks**. The assistant selects the receipts that are easy to miscount in the loaded period. For similar deposits it checks exact USDC movements. For a Uniswap exchange it queries the factory at the execution block. Each result links to the original transaction. A disagreement or an unavailable node stays visible, and you can download the findings with their transaction hashes and block numbers. Payments with an unknown purpose remain available for a separate payer-receipt search. [Check a real deposit pair](https://eeeeye.github.io/daybook-wallet/?lang=en&view=deposits&review=1) · [Check a real Uniswap exchange](https://eeeeye.github.io/daybook-wallet/?lang=en&view=real&review=1)

1. In **Example wallet**, open the 1,240 USDC Aster Studio receipt. Its signed payment advice lists 1,100 USDC for work and 140 for travel. Open the signature check and edit the memo to see what happens.
2. Ask **“Was the 80 USDC my salary?”** in **Statement summary & questions**. The transaction initially proves only that money arrived. Choose **Find payment details**. A second sender's signed receipt identifies the 80 as train fare. The same answer updates, reimbursements rise to 220, and work income stays at 1,100. [Try the question](https://eeeeye.github.io/daybook-wallet/?lang=en&view=example&ask=deposit)
3. Choose **Find a payment from a receipt** and try the train receipt. You can paste your own excerpt containing an exact token amount, plus a UTC date or hash. Daybook shows every match in the loaded entries and lets you decide which one to annotate.
4. Open the real Ethereum trade and click **Verify with the Uniswap factory**. Daybook calls the WBTC/WETH factory at block 12,992,661 and compares the returned pool to the contract that emitted the Swap event. The wallet exchanged 0.25 ETH for 0.01713487 WBTC and paid 0.00930825 ETH in gas. Its incoming-payment total is zero. [Open the factory check](https://eeeeye.github.io/daybook-wallet/?lang=en&view=real&proof=pool) · [Ethereum transaction](https://etherscan.io/tx/0x000007e1111cbd97f74cfc6eea2879a5b02020f26960ac06f4af0f9395372b64)
5. Choose **Open wallet or transaction**, select **Sepolia** and type `daybook-journal.eth`. Choose **Verify this ENS name**, then **Find this name’s journal**. **Open the named journal** takes you to the Daybook site advertised by the name owner. The judge link prefills the name and network. [Try the live ENS lookup](https://eeeeye.github.io/daybook-wallet/?lang=en&agent=daybook-journal.eth&chain=11155111)

## How the journal reaches a decision

The reconciliation assistant is deterministic. Its inputs are public movements, authenticated pool addresses and payer signatures. An ordinary transfer carries an amount, an asset and addresses. Working income or reimbursement requires additional evidence. A personal note records the user's own interpretation.

The question box uses a small bilingual example-based classifier in the browser to select an accounting query. It retrieves matching entries and calculates the answer from their evidence. Ask how much USDC came in or which receipts establish work income. Save a private address label, then ask “How much USDC did June payer send me?” to see that address's total and source receipts in the selected period. A shared label or shortened address needs a full address to distinguish the senders. An exact amount and currency can also narrow a question to one receipt. The user's question stays in the browser. [Question model and accounting tools](src/questions.mjs)

- **Movements.** The reader reconciles ERC-20 events, WETH wrap/unwrap events and native ETH transfers from the selected wallet's perspective. Amounts use integer arithmetic throughout. Gas is separate. Complex or incomplete activity is displayed with the evidence available. Marking a transfer between your own wallets excludes it from both payment totals.
- **ENS.** Daybook calls the ENS DAO Universal Resolver at a pinned block on the selected chain. Opening a name reads its address record. Naming an address checks the primary name against its forward record. The assistant can follow an issuer's ENSIP-26 `agent-endpoint[web]` record to a receipt directory. [ENS Universal Resolver](https://docs.ens.domains/resolvers/universal/) · [ENSIP-26 agent text records](https://docs.ens.domains/ensip/26/)
- **Signed purpose.** A cooperating payer can publish an HTTPS service card containing its ENS `name` and a Daybook-specific `daybook.receipts` directory on that origin. A file named after the transaction hash contains `{ message, signature }`. Daybook checks the EIP-712 signature, chain, transaction, recipient, token, transferred amount and two line items. A missing or conflicting document leaves the transfer open for review. [Receipt search](src/reader.mjs) · [Signing schema](src/advice.mjs)
- **Uniswap.** A verified exchange must include a swap event from a pool whose address is independently derived from the chain's official v2 or v3 factory, and wallet movements connected to the pool. The product reconstructs historical execution from the receipt. [Pool and wallet accounting](src/ledger.mjs) · [Uniswap's published example transaction](https://developers.uniswap.org/docs/ecosystem/subgraphs/guides/v3-query-examples) · [Developer feedback](FEEDBACK.md)

### Verify the Uniswap integration

The public app produced both reports below. To repeat either check, open the corresponding wallet view and choose **Run on-chain checks**.

| Ethereum transaction | Wallet outcome | Independent factory check |
| --- | --- | --- |
| [USDC to WETH, December 6, 2026](https://eeeeye.github.io/daybook-wallet/?lang=en&view=tx-1-0x71fcb9a32527ecc97f76b578fd9da8e4259a1e7c0b26c00418dc8c5be63dda7e-0x6356331182c8c97268b4618deac455d38e5dcd8d&review=1) | Spent 410.967581 USDC, received 0.290171900489845118 WETH | v2 `getPair` at block 26,570,512. [Downloaded report](evidence/uniswap/mainnet-v2.json) · [Source receipt](https://etherscan.io/tx/0x71fcb9a32527ecc97f76b578fd9da8e4259a1e7c0b26c00418dc8c5be63dda7e) |
| [ETH to WBTC, August 9, 2021](https://eeeeye.github.io/daybook-wallet/?lang=en&view=real&review=1) | Spent 0.25 ETH, received 0.01713487 WBTC | v3 `getPool` at block 12,992,661. [Downloaded report](evidence/uniswap/mainnet-v3.json) · [Source receipt](https://etherscan.io/tx/0x000007e1111cbd97f74cfc6eea2879a5b02020f26960ac06f4af0f9395372b64) |

| What to inspect | Evidence |
| --- | --- |
| Derive the pool from the factory, tokens and fee | [Factory and pool derivation](https://github.com/Eeeeye/daybook-wallet/blob/2cc77b352bbce8a4611ed01448c5c8e358ba503a/src/ledger.mjs#L65-L81) · [Match the receipt emitter](https://github.com/Eeeeye/daybook-wallet/blob/2cc77b352bbce8a4611ed01448c5c8e358ba503a/src/ledger.mjs#L138-L164) |
| Follow the wallet’s assets and wrapping events into the pool | [Wallet movements](https://github.com/Eeeeye/daybook-wallet/blob/2cc77b352bbce8a4611ed01448c5c8e358ba503a/src/ledger.mjs#L194-L243) |
| Read the historical factory and confirm the emitting pool at the same block | [Pinned RPC calls and receipt checks](https://github.com/Eeeeye/daybook-wallet/blob/2cc77b352bbce8a4611ed01448c5c8e358ba503a/src/network.mjs#L282-L341) · [Mainnet v3 factory](https://etherscan.io/address/0x1f98431c8ad98523631ae4a59f267346ea31f984) · [WBTC/WETH 0.05% pool](https://etherscan.io/address/0x4585fe77225b41b697c938b018e2ac67ac5a20c0) |

### Locate a journal through ENS

Enter an ENS name under **Open wallet or transaction**, select its network and choose **Verify this ENS name**, then **Find this name’s journal**. Daybook reads the name's address and ENSIP-26 `agent-endpoint[web]` at a single block. It checks the name inside the published service card and displays a link to the journal on that same HTTPS origin. This lets the owner move the service and lets a reader verify where the name leads.

`daybook-journal.eth` is registered on Sepolia. At block 12,281,940 the registrar assigned the name to `0x8FA6532A2573E0D25506B600806ea30f934A3F6F`. At block 12,281,958 its web service record was empty. At the next block the same name resolved to Daybook’s HTTPS service card. The card names `daybook-journal.eth` and opens the public wallet journal. [Try it in English](https://eeeeye.github.io/daybook-wallet/?lang=en&agent=daybook-journal.eth&chain=11155111) · [Registration transaction](https://sepolia.etherscan.io/tx/0xbc1c3a6c3d8d4e4ecf27aaf44628ac163a6046ba9e119c2b597651c293d28b8b) · [Service record transaction](https://sepolia.etherscan.io/tx/0x0066d1ca8cd6390e1687983ecaa1c897e674b46307aa27db1d4ccdb3611680ba) · [Service card](https://eeeeye.github.io/daybook-wallet/agent.json) · [Verification data](evidence/ens/daybook-sepolia.json)

## Data and scope

The six-entry example, the two payers and their receipts are fictional. Their signatures are checked in the browser. The real-trade workspace contains a public Ethereum receipt and supports live refresh. The ENS lookup is live. The project's example issuers have no on-chain registration. Real issuer discovery supports a single-token ERC-20 payment with one sending address and a compatible directory published by that payer. A forward-confirmed ENS name identifies the address that currently controls the record. Payment purpose needs separate evidence.

Wallet import reads direct transactions, ERC-20 transfers and internal ETH transfers in batches of six distinct transactions. Load earlier activity to extend the statement or refresh to pick up new records. Each hash counts once. An unavailable index or receipt is marked for retry. Summary totals cover the loaded entries in each currency. The address view groups single-counterparty payments by their full address. Private labels, notes and recovered documents stay in this browser. A public wallet or transaction link opens from fresh browser storage with its public chain data.

Blockscout indexes wallet activity. When a transaction lookup is slow or unavailable, Daybook can also read the hash directly from Ethereum nodes. It checks the receipt against the containing block and uses execution traces to account for internal ETH transfers. If the traces are unavailable, the journal shows the available evidence and marks incomplete activity. A user-initiated issuer search sends the public transaction hash to the service advertised by the payer. Some off-chain ENS resolvers require CCIP Read and may be unavailable.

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

Open `http://localhost:4173/`. The browser suite exercises English and Chinese, light and dark appearance, and narrow and wide layouts. The live suite checks ENS, a real swap, both USDC comparison receipts, a shared link in a fresh browser, and public wallet history. Both browser suites accept a site URL as their last argument. Set `CHROME_PATH` to use another Chromium executable. The generated site in `docs/` is self-contained for the example wallet and archived receipts. Live lookups need network access.

Daybook is a new project for Agentic Markets. It reads public data without connecting a wallet. [MIT license](LICENSE)

## How this project was built

Wenye selected the everyday-wallet use case, set the requirement to build a fresh journal and asked for checks using real wallets. Two instructions that shaped the build were “让web3钱包交易记录更好懂” (make wallet history easier to understand) and “切到真实钱包的场景去测试一下” (test with a real wallet). Wenye also asked what new evidence would change an assistant's answer. That question shaped the before-and-after receipt investigation.

OpenAI Codex implemented the browser interface (`src/app.mjs`, `src/app.css`, `src/inspector.mjs`), accounting and reconciliation (`src/ledger.mjs`, `src/statement.mjs`, `src/reader.mjs`, `src/questions.mjs`, `src/period-review.mjs`), ENS and public-data readers (`src/ens.mjs`, `src/network.mjs`, `src/history.mjs`, `src/wallet.mjs`), and their tests in `test/`. It also prepared the public transaction fixtures and the timed narration script and recorder (`src/narration.json`, `src/voice.mjs`). The running reconciliation assistant uses deterministic checks and a local question classifier.

The 2:46 demo opens with Wenye asking whether changing dollars into euros should count as spending. At 0:09 a real 410.967581 USDC debit puts that question to the test. Daybook finds its reconciliation service through ENS and checks the exchange against Uniswap. The next two chapters cover lookalike deposits and a signed reimbursement. The recording studio follows the English script cue by cue and saves the narrated video locally. [Watch the demo](https://eeeeye.github.io/daybook-wallet/watch.html) · [Read the English voiceover](docs/media/daybook-voiceover.en.txt) · [Record narration](https://eeeeye.github.io/daybook-wallet/narrate.html)

Codex prepared the showcase cover using a screenshot of the real deposit comparison and adapted the interface’s book mark into the project icon.

### First build timeline

All times below are on December 6, 2026, in Beijing (UTC+8). The local milestones use the creation times of the original directories, source files and screenshots. Git records the first commit time, and GitHub Actions records the deployment. The two original PNGs were added to the repository after that first release.

| Time | What happened |
| --- | --- |
| 01:19:52 | Created the Daybook workspace and its source directory. |
| 01:21:48 | Created the ledger module. Its first committed version follows the wallet's transfers, identifies swaps and accounts for gas separately. [First ledger source](https://github.com/Eeeeye/daybook-wallet/blob/24cd86509fcbc0696985cd41cf352a359c364f8f/src/ledger.mjs) |
| 01:29:17–01:32:19 | Created the page markup and browser code for the statement and its receipt view. |
| 01:34:06 | Captured the first desktop check. The example wallet showed 1,320 USDC received. Aster Studio's signed receipt accounted for 1,100 USDC of work and 140 USDC of reimbursement. A separate 80 USDC payment was still unclassified. |
| 01:40:51 | Captured the same example wallet again. The statement now had an **In / Out** switch and an **Investigate a deposit** action. The link to the real Uniswap trade had moved from the bottom of the activity list to the top of the page. |
| 01:56:20 | Committed the journal, the real Ethereum swap fixture, the tests and the built site together. [First commit](https://github.com/Eeeeye/daybook-wallet/commit/24cd86509fcbc0696985cd41cf352a359c364f8f) |
| 01:57:37–01:58:09 | The first GitHub Pages run started and successfully deployed that commit. [Deployment log](https://github.com/Eeeeye/daybook-wallet/actions/runs/47550838404) |

| First desktop check · 01:34:06 | Second desktop check · 01:40:51 |
| --- | --- |
| [![Example statement showing 1,320 USDC received and the selected Aster Studio receipt](evidence/first-build/statement-013406.png)](evidence/first-build/statement-013406.png) | [![The same wallet with the In and Out switch, deposit investigation and real-trade link near the heading](evidence/first-build/statement-014051.png)](evidence/first-build/statement-014051.png) |
