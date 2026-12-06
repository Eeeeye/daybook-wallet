import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import original from "../evidence/uniswap/mainnet-v2.json" with { type: "json" };
import deposits from "../src/deposits.json" with { type: "json" };

const root = new URL(process.argv[2] || "https://eeeeye.github.io/daybook-wallet/");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const hash = original.checks[0].hash;
async function run(page) {
  await page.locator("#run").click();
  await page.waitForFunction(() => !document.querySelector("#run").disabled, null, {timeout: 100000});
  assert.ok(await page.locator("#result").isVisible(), await page.locator("#progress").innerText());
}
try {
  const page = await browser.newPage({viewport: {width: 1280, height: 800}});
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(new URL("?lang=en", root).href);
  await page.locator("#explain-usdc").click();
  await page.locator("#example").click();
  assert.equal(await page.locator("#tx").inputValue(), hash);
  await run(page);
  assert.match(await page.locator("#state").innerText(), /Reconciled/);
  assert.match(await page.locator("#return-amount").innerText(), /0.290172 WETH/);
  assert.match(await page.locator("#facts").innerText(), /0 USDC/);
  await page.locator("#evidence summary").click();
  assert.deepEqual(await Promise.all(["opening","movement","closing"].map(id => page.locator("#"+id).innerText())),
    ["4,570.709526","−410.967581","4,159.741945"]);
  assert.match(await page.locator("#asset-exact").innerText(), /0.290171900489845118 WETH/);
  assert.match(await page.locator("#remainder").innerText(), /0 USDC/);
  assert.match(await page.locator("#ens-proof").innerText(), /daybook-journal.eth.*Sepolia.*Block/);
  assert.match(await page.locator("#pool-proof").innerText(), /v2 getPair.*26,570,512/);
  assert.equal(await page.locator("#receipt").getAttribute("href"), "https://etherscan.io/tx/" + hash);
  const downloaded = page.waitForEvent("download");
  await page.locator("#download").click();
  const file = await downloaded;
  const report = JSON.parse(await readFile(await file.path(), "utf8"));
  assert.equal(report.agent.action.web, new URL("balance.html", root).href);
  assert.equal(report.agent.chainId, 11155111);
  assert.equal(report.balance.other, "0");
  assert.equal(report.balance.residual, "0");
  assert.equal(report.uniswap.pools[0].blockHash, report.balance.closingHash);
  assert.equal(report.externalUsdcPaid, "0");
  assert.equal(report.ownGasWei, "45529137261619");
  if (process.argv[3]) await file.saveAs(process.argv[3]);
  console.log("PASS live named service, both balances, historical factory, net movements and downloadable evidence");

  await page.setViewportSize({width: 390, height: 844});
  await page.locator("#language").click();
  assert.match(await page.locator("#result-title").innerText(), /USDC 已兑换为 WETH/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator("#wallet").fill(deposits.wallet);
  assert.equal(await page.locator("#result").isVisible(), false);
  await page.locator("#tx").fill(deposits.records.find(tx => tx.hash.startsWith("0x3d1c")).hash);
  await run(page);
  assert.equal(await page.locator("#movement").innerText(), "+11.147528");
  assert.match(await page.locator("#state").innerText(), /核平/);
  assert.equal(await page.locator("#return-leg").isVisible(), false);
  await page.locator("#evidence summary").click();
  assert.equal(await page.locator("#tx-source").innerText(), "以太坊回执");
  console.log("PASS independent received transfer on a second wallet, Chinese mobile layout and stale evidence cleared");
  await page.locator("#tx").fill(hash);
  await page.locator("#run").click();
  await page.waitForFunction(() => !document.querySelector("#run").disabled,null,{timeout:95000});
  assert.match(await page.locator("#progress").innerText(), /没有参与/);
  assert.equal(await page.locator("#result").isVisible(), false);
  await page.goto(new URL("?lang=en&view=tx-1-" + hash + "-" + original.wallet, root).href);
  const debit = page.locator("#debit-focus");
  await debit.waitFor({timeout:90000});
  assert.match(await debit.innerText(), /−410.967581 USDC/);
  await debit.click();
  await page.waitForFunction(()=>document.querySelector("#state")?.textContent.includes("Reconciled"),null,{timeout:95000});
  assert.equal(await page.locator("#asset-arrow").isVisible(), true);
  assert.deepEqual(errors, []);
  console.log("PASS unrelated-wallet rejection and one-click check from the real wallet debit");
} finally { await browser.close(); }
