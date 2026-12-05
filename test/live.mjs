import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import real from "../src/mainnet.json" with { type: "json" };
import { testSite } from "./site.mjs";

const site = await testSite(process.argv[2]);
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, headless: true }
    : { channel: "chrome", headless: true },
);
async function completed(page, timeout = 100000) {
  await page.waitForFunction(
    () =>
      !document.querySelector("#import-dialog").open ||
      document.querySelector("#lookup-status").classList.contains("error"),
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
  await page.locator('[data-mode="tx"]').click();
  await page.locator("#lookup").fill(real.hash);
  await page.locator("#go").click();
  await completed(page);
  assert.match(await page.locator("#receipt").innerText(), /0\.01713487 WBTC/);
  const share = page.url();
  assert.ok(share.includes(real.hash));
  await page.locator("#chain-proof summary").click();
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
} finally {
  await browser.close();
  await site.close();
}
