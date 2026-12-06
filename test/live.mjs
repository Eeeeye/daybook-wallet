import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import real from "../src/mainnet.json" with { type: "json" };
import deposits from "../src/deposits.json" with { type: "json" };
import v2Report from "../evidence/uniswap/mainnet-v2.json" with { type: "json" };
import journal from "../evidence/ens/daybook-sepolia.json" with { type: "json" };
import { testSite } from "./site.mjs";

const site = await testSite(process.argv[2]);
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, headless: true }
    : { channel: "chrome", headless: true },
);
async function completed(page, timeout = 100000) {
  await page.waitForFunction(
    () => {
      const dialog = document.querySelector("#import-dialog");
      return dialog && document.querySelector("#workspace option") &&
        (!dialog.open || document.querySelector("#lookup-status").classList.contains("error"));
    },
    null,
    { timeout },
  );
  assert.equal(
    await page.locator("#import-dialog").evaluate((el) => el.open),
    false,
    await page.locator("#lookup-status").textContent(),
  );
}
try {
  const page = await browser.newPage();
  await page.goto(site.url + "?lang=en");
  await page.locator("#open-import").click();
  await page.locator("#lookup").fill("ur.integration-tests.eth");
  await page.locator("#verify-name").click();
  await page.waitForFunction(
    () => !document.querySelector("#verify-name").disabled,
    null,
    { timeout: 25000 },
  );
  assert.match(
    await page.locator("#name-result").innerText(),
    /0x2222222222222222222222222222222222222222.*Block [0-9]+/i,
  );
  console.log("PASS live ENS forward record and block");
  const named = await browser.newPage({ locale: "en-US" });
  const params = new URLSearchParams({
    lang: "en",
    agent: journal.name,
    chain: String(journal.chainId),
  });
  await named.goto(site.url + "?" + params);
  assert.equal(await named.locator("#lookup").inputValue(), journal.name);
  assert.equal(
    await named.locator("#chain").inputValue(),
    String(journal.chainId),
  );
  await named.getByRole("button", { name: "Verify this ENS name" }).click();
  await named.locator("#discover-journal").waitFor({ timeout: 45000 });
  const identity = await named.locator("#name-result").innerText();
  assert.ok(
    identity.toLowerCase().includes(journal.owner.toLowerCase()),
    identity,
  );
  assert.match(identity, /Sepolia · Block \d+/);
  await named.locator("#discover-journal").click();
  const journalLink = named.getByRole("link", {
    name: "Open the named journal",
  });
  await journalLink.waitFor({ timeout: 45000 });
  const cardLink = named.getByRole("link", { name: "Service card" });
  assert.equal(await cardLink.getAttribute("href"), journal.serviceRecord.value);
  assert.equal(await journalLink.getAttribute("href"), journal.publishedJournal);
  const [destination] = await Promise.all([
    named.waitForEvent("popup"),
    journalLink.click(),
  ]);
  await destination.waitForURL(journal.publishedJournal);
  await destination.getByRole("heading", { name: "Wallet journal" }).waitFor();
  await destination.close();
  await named.close();
  console.log(
    "PASS Sepolia judge link, live journal discovery and public destination",
  );
  await page.goto(site.url + "?lang=en&view=deposits&review=1");
  await page.locator("#close-inspector").click();
  await page.locator("#open-import").click();
  await page.locator('[data-mode="tx"]').click();
  // Hold only the explorer requests. All balances, logs and traces below
  // must come from the public Ethereum nodes in a fresh browser.
  const explorer = "https://eth.blockscout.com/**";
  await page.route(explorer, () => {});
  await page.locator("#lookup").fill(real.hash);
  await page.locator("#go").click();
  await completed(page);
  const imported = await page.locator("#receipt").innerText();
  assert.match(imported, /0\.25 ETH/);
  assert.match(imported, /0\.01713487 WBTC/);
  assert.match(imported, /0\.00930825 ETH/);
  await page.unroute(explorer);
  console.log("PASS manual hash from the judge entry with Blockscout stalled");
  const share = page.url();
  assert.ok(share.includes(real.hash));
  await page.locator("#chain-proof summary").click();
  await page.locator("[data-factory]").first().click();
  const factory = page.locator(".factory-check .status").first();
  await factory.locator("a").first().waitFor({ timeout: 45000 });
  assert.match(await factory.innerText(), /12992661/);
  assert.equal(
    await factory.locator("a").last().getAttribute("href"),
    "https://etherscan.io/address/0x4585fe77225b41b697c938b018e2ac67ac5a20c0",
  );
  console.log("PASS live historical getPool and matching Swap log");
  await page.locator("[data-recheck]").click();
  await page.waitForFunction(
    () => !document.querySelector("[data-recheck]").disabled,
    null,
    { timeout: 50000 },
  );
  assert.match(
    await page.locator("#recheck-status").innerText(),
    /Live receipt loaded/,
  );
  console.log(
    "PASS live Ethereum transaction, authenticated Uniswap pool and refresh",
  );
  const clean = await browser.newPage();
  await clean.goto(share);
  await clean
    .locator("#import-dialog")
    .waitFor({ state: "hidden", timeout: 50000 });
  await clean.locator(".entry").first().waitFor();
  assert.equal(await clean.locator(".entry").count(), 1);
  assert.match(await clean.locator("#receipt").innerText(), /0\.01713487 WBTC/);
  console.log("PASS shared public transaction in fresh browser storage");
  await clean.locator("#open-import").click();
  await clean.locator("#lookup").fill(real.from);
  await clean.locator("#go").click();
  await completed(clean, 150000);
  assert.match(clean.url(), /wallet-1-0x/);
  const count = await clean.locator(".entry").count();
  assert.ok(count > 0 && count <= 6);
  console.log("PASS independent wallet history; visible month entries", count);

  await clean.goto(site.url + "?lang=en&view=deposits");
  await clean.locator("#ledger-insights button").click();
  const inspector = clean.locator("#activity-inspector");
  await inspector
    .getByRole("button", { name: "Recheck both receipts on chain" })
    .click();
  await clean.waitForFunction(
    () => !document.querySelector(".compare-actions button").disabled,
    null,
    { timeout: 45000 },
  );
  assert.match(
    await inspector.locator("[role=status]").innerText(),
    /11\.147528 USDC and 0 USDC/,
  );
  console.log("PASS fresh RPC verification of both archived deposits");
  await clean.locator("#close-inspector").click();
  await clean.goto(site.url + "?lang=en&view=deposits&review=1");
  await inspector.getByRole("button", { name: "Run on-chain checks" }).click();
  const downloadProof = inspector.getByRole("button", {
    name: "Download evidence",
  });
  await downloadProof.waitFor({ timeout: 65000 });
  assert.match(
    await inspector.locator(".review-status").innerText(),
    /2 of 2.*11\.147528 USDC/,
  );
  const downloaded = clean.waitForEvent("download");
  await downloadProof.click();
  const file = await downloaded;
  const stream = await file.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const proof = JSON.parse(Buffer.concat(chunks));
  assert.equal(proof.wallet, deposits.wallet);
  assert.deepEqual(proof.checks.map((c) => c.usdc).sort(), ["0", "11.147528"]);
  assert.ok(proof.checks.every((c) => c.receipt.endsWith(c.hash)));
  assert.equal(proof.purposeUnconfirmed.length, 1);
  console.log("PASS automatic period checks and downloaded mainnet evidence");
  await clean.locator("#close-inspector").click();
  await clean.locator("#case-wallet").click();
  await clean.waitForURL(url => url.searchParams.get("view") === "wallet-1-" + deposits.wallet);
  await completed(clean, 150000);
  await clean.locator("#history-actions").waitFor({ timeout: 150000 });
  assert.ok(clean.url().includes(deposits.wallet));
  const storageState = () =>
    clean.evaluate(() => {
      const address = new URL(location.href).searchParams.get("view");
      const wallet = JSON.parse(
        localStorage.getItem("daybook.v1.imports"),
      ).find((w) => w.id === address);
      return {
        hashes: wallet.records.map((r) => r.hash),
        more: wallet.more,
        partial: wallet.partial,
      };
    });
  const first = await storageState();
  assert.ok(first.hashes.length > 0 && first.hashes.length <= 6 && first.more);
  async function runHistory(button) {
    await clean.locator(button).click();
    await clean.waitForFunction(
      () => !document.querySelector("#refresh-wallet").disabled,
      null,
      { timeout: 180000 },
    );
    assert.ok(
      !(await clean.locator("#history-status").getAttribute("class")).includes(
        "error",
      ),
      await clean.locator("#history-status").innerText(),
    );
    return storageState();
  }
  let state = first;
  for (let i = 0; i < 16 && (state.more || state.partial); i++) {
    state = await runHistory("#load-older");
  }
  assert.equal(state.partial, false);
  assert.equal(state.more, false);
  assert.ok(state.hashes.length > first.hashes.length);
  assert.equal(new Set(state.hashes).size, state.hashes.length);
  assert.ok(deposits.records.every((r) => state.hashes.includes(r.hash)));
  const refreshed = await runHistory("#refresh-wallet");
  assert.equal(new Set(refreshed.hashes).size, refreshed.hashes.length);
  assert.ok(state.hashes.every((h) => refreshed.hashes.includes(h)));
  if (state.hashes.length === refreshed.hashes.length)
    assert.equal(refreshed.more, false);
  await clean.locator("#period").selectOption("2026-06");
  assert.match(await clean.locator("#headline").innerText(), /535\.772156/);
  assert.equal(await clean.locator("#ledger-insights button").count(), 2);
  await clean.locator("#statement-note summary").click();
  await clean.locator("#question").fill("Why do two deposits look the same?");
  await clean.locator("#question-form button").click();
  assert.match(
    await clean.locator("#answer-text").innerText(),
    /330\.911864 USDC/,
  );
  assert.equal(await clean.locator("#answer-sources button").count(), 4);
  await clean.reload();
  await clean.locator("#history-actions").waitFor();
  assert.equal((await storageState()).hashes.length, refreshed.hashes.length);
  console.log(
    "PASS paging, refresh and persistence for public wallet",
    state.hashes.length,
    "receipts; June canonical USDC 535.772156, two lookalike pairs contribute 330.911864 USDC",
  );
  const [v2] = v2Report.checks;
  const route = "tx-" + v2Report.chain + "-" + v2.hash + "-" + v2Report.wallet;
  await page.goto(site.url + "?lang=en&view=" + route + "&review=1");
  const importedReview = page.locator(
    '#activity-inspector[data-screen="review"][open]',
  );
  await importedReview.waitFor({ timeout: 90000 });
  await importedReview
    .getByRole("button", { name: "Run on-chain checks" })
    .click();
  await importedReview
    .getByRole("button", { name: "Download evidence" })
    .waitFor({ timeout: 65000 });
  assert.match(await importedReview.innerText(), /Uniswap v2 exchange/);
  assert.match(
    await importedReview.locator(".review-verdict").innerText(),
    new RegExp("Pool confirmed at block " + v2.block),
  );
  assert.match(
    await importedReview.locator(".review-status").innerText(),
    /zero to payments received/,
  );
  console.log(
    "PASS independent mainnet v2 import, getPair and wallet classification",
  );
} finally {
  await browser.close();
  await site.close();
}
