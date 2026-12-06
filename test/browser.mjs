import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";
import { testSite } from "./site.mjs";

const site = await testSite(process.argv[2]),
  base = site.url;
const out = process.env.DAYBOOK_SCREENSHOTS;
if (out) await fs.mkdir(out, { recursive: true });
const shot = async (page, name) => {
  if (out)
    await page.screenshot({
      path: path.join(out, name + ".png"),
      fullPage: true,
    });
};
const browser = await chromium.launch(
  process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH, headless: true }
    : { channel: "chrome", headless: true },
);
try {
  for (const [width, lang, scheme] of [
    [1440, "en", "light"],
    [390, "zh", "dark"],
    [320, "en", "light"],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height: width > 800 ? 960 : 844 },
      colorScheme: scheme,
      isMobile: width < 800,
      hasTouch: width < 800,
      reducedMotion: "reduce",
    });
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.goto(base + "?lang=" + lang + "&view=example", {
      waitUntil: "domcontentloaded",
    });
    const rows = page.locator(".entry");
    await rows.first().waitFor();
    assert.equal(await rows.count(), 6);
    assert.match(await page.locator("#headline").innerText(), /1,320/);
    assert.match(await page.locator("#break-items").innerText(), /1,100/);
    await page.locator("#statement-note summary").click();
    assert.match(await page.locator("#summary-text").innerText(), /80/);
    await page.locator("#sample-question").click();
    assert.equal(await page.locator("#answer-sources button").count(), 1);
    assert.match(
      await page.locator("#answer-text").innerText(),
      lang === "zh" ? /仍需凭据/ : /needs evidence/,
    );
    await page.locator("#ask-investigate").click();
    assert.match(
      await page.locator("#answer-text").innerText(),
      lang === "zh" ? /80 USDC 是报销/ : /80 USDC to reimbursements/,
    );
    await page.locator("#reset-example").click();
    await shot(page, "statement-" + width);
    const fits = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    assert.ok(fits, "horizontal overflow on " + width);
    await page.locator('[data-side="sent"]').click();
    assert.match(await page.locator("#headline").innerText(), /73\.1/);
    assert.match(await page.locator("#summary-text").innerText(), /73\.1/);
    await page.locator("#statement-note summary").click();
    await page.locator('[data-side="received"]').click();
    await page.locator("#open-match").click();
    await page.locator("#use-example").click();
    await page.locator("#match-form .primary").click();
    assert.equal(await page.locator("[data-match]").count(), 1);
    await page.locator("[data-match]").click();
    assert.match(await page.locator("#note-input").inputValue(), /80 USDC/);
    assert.equal(
      await page.locator("#edit-note").evaluate((el) => el.open),
      true,
    );
    if (width < 721) await page.locator("#close-receipt").click();
    await page.locator("#review-next").click();
    await page.locator("[data-investigate]").click();
    await page.locator("#receipt .proof-tag").waitFor();
    assert.match(await page.locator("#break-items").innerText(), /220/);
    if (width < 721) await page.locator("#close-receipt").click();
    await page.locator("#reset-example").click();
    await rows.first().click();
    await page.locator("#signature summary").click();
    await page.locator("#memo-check").fill("A different description");
    assert.ok(
      await page
        .locator("#sig-status")
        .evaluate((el) => el.classList.contains("error")),
    );
    await page.locator("[data-restore]").click();
    assert.ok(
      !(await page
        .locator("#sig-status")
        .evaluate((el) => el.classList.contains("error"))),
    );
    if (width < 721) await page.locator("#close-receipt").click();
    await page.locator('[data-filter="review"]').click();
    assert.equal(await rows.count(), 1);
    await rows.first().click();
    await page.locator("#edit-note summary").click();
    await page.locator("#note-category").selectOption("reimbursement");
    await page.locator("#note-input").fill("Rail ticket");
    await page.locator("#note-form button").first().click();
    assert.equal(await rows.count(), 0);
    assert.match(await page.locator("#break-items").innerText(), /220/);
    await page.reload();
    await page.locator(".entry").first().waitFor();
    assert.match(await page.locator("#break-items").innerText(), /220/);
    await page.locator("#search").fill("Rail ticket");
    assert.equal(await rows.count(), 1);
    await page.locator("#search").fill("nonsensical-search-key");
    assert.equal(await rows.count(), 0);
    await page.locator("[data-showall]").click();
    assert.equal(await rows.count(), 6);
    await page.locator("#open-import").click();
    await page.locator('[data-mode="tx"]').click();
    await page.locator("#lookup").fill("bad-hash");
    await page.locator("#go").click();
    await page.locator("#lookup-status.error").waitFor();
    await page.locator("#cancel-import").click();
    await page.locator("#example-mainnet").click();
    assert.equal(await rows.count(), 1);
    await rows.first().click();
    assert.match(
      await page.locator("#receipt").innerText(),
      /0\.01713487 WBTC/,
    );
    assert.match(await page.locator("#headline").textContent(), /^0$/);
    await page.locator("#chain-proof summary").click();
    assert.ok(
      (await page.locator("#receipt a").getAttribute("href")).includes(
        "etherscan.io/tx/",
      ),
    );
    await shot(page, "real-" + width);
    if (width < 721) await page.locator("#close-receipt").click();
    await page.locator("#compare-example").click();
    await page.locator("#ledger-insights button").first().waitFor();
    assert.equal(await rows.count(), 2);
    assert.match(await page.locator("#headline").innerText(), /11\.147528/);
    assert.equal(
      await rows
        .filter({ hasText: lang === "zh" ? "USDC 到账 0" : "0 USDC received" })
        .count(),
      1,
    );
    const details = page.locator("#activity-inspector");
    await page.locator("#ledger-insights button").click();
    assert.equal(await details.locator(".compare-receipt").count(), 2);
    assert.match(
      await details.locator(".compare-head").first().innerText(),
      /\+11\.147528 USDC/,
    );
    assert.match(
      await details.locator(".compare-head").last().innerText(),
      /0 USDC/,
    );
    assert.match(await details.locator(".inspector-intro").innerText(), /24/);
    assert.ok(
      await details.evaluate((el) => el.clientWidth >= el.scrollWidth - 1),
      "comparison overflows at " + width,
    );
    if (out)
      await page.screenshot({
        path: path.join(out, "compare-" + width + ".png"),
      });
    await details
      .locator(".compare-receipt")
      .first()
      .getByRole("button")
      .click();
    const sender = "0x5009e9b9058f9a7aad42d01ffe3d8e94788fb01e";
    await page.locator("[data-party-history]").click();
    assert.match(await details.innerText(), new RegExp(sender));
    const label = lang === "en" ? "June payer" : "六月来款人";
    await details.locator(".alias-form input").fill(label);
    await details.locator(".alias-form button").click();
    assert.equal(await page.locator("#inspector-title").innerText(), label);
    await page.keyboard.press("Escape");
    if (width < 721) await page.locator("#close-receipt").click();
    assert.equal(await rows.filter({ hasText: label }).count(), 1);
    await page.reload();
    await rows.first().waitFor();
    assert.equal(await rows.filter({ hasText: label }).count(), 1);
    await page.locator("#open-parties").click();
    assert.equal(await details.locator(".insight-row").count(), 2);
    await details.getByRole("button", { name: new RegExp(label) }).click();
    assert.match(await details.innerText(), new RegExp(sender));
    await page.locator("#close-inspector").click();
    await page.locator("#statement-note summary").click();
    await page.locator("#sample-question").click();
    assert.equal(await page.locator("#answer-sources button").count(), 2);
    assert.match(
      await page.locator("#answer-text").innerText(),
      /11\.147528 USDC/,
    );
    await page
      .locator("#question")
      .fill(
        lang === "en"
          ? "How much USDC did " + label + " send me?"
          : label + "给我转了多少 USDC？",
      );
    await page.locator("#question-form button").click();
    assert.equal(await page.locator("#answer-sources button").count(), 1);
    assert.equal(
      await page.locator("#answer-sources button").getAttribute("data-source"),
      "0x3d1cc1d78121a8bc54f1cbc803cb1c8a7cb923631571e6bf71ca5ce5063696e7",
    );
    assert.match(
      await page.locator("#answer-text").innerText(),
      /11\.147528 USDC/,
    );
    assert.match(
      await page.locator("#answer-text").innerText(),
      new RegExp(label),
    );
    await page.locator("#search").fill(label);
    assert.equal(await rows.count(), 1);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      "ledger overflows at " + width,
    );
    await page.locator("#language").click();
    assert.equal(
      await page.locator("html").getAttribute("lang"),
      lang === "en" ? "zh-CN" : "en",
    );
    await page.goto(site.url + "?lang=" + lang + "&view=deposits&compare=1");
    await page.locator(".compare-grid").waitFor();
    assert.equal(
      await page.locator("#activity-inspector").evaluate((d) => d.open),
      true,
    );
    await page.goto(site.url + "?lang=" + lang + "&view=real&proof=pool");
    assert.equal(
      await page.locator("#chain-proof").evaluate((d) => d.open),
      true,
    );
    await page.locator("[data-factory]").first().waitFor();
    await page.goto(site.url + "?lang=" + lang + "&view=deposits&review=1");
    const review = page.locator('#activity-inspector[data-screen="review"]');
    await review.waitFor();
    assert.equal(await review.locator(".review-list li").count(), 2);
    assert.ok(
      await review.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    await page.route(
      /^https:\/\/(ethereum-rpc\.publicnode\.com|eth\.drpc\.org)\//,
      (route) => route.abort(),
    );
    await review.locator(".review-actions .action").click();
    await review
      .locator(".review-verdict[data-state=unavailable]")
      .last()
      .waitFor();
    assert.match(
      await review.locator(".review-status").innerText(),
      lang === "en" ? /0 of 2/ : /有 0 项/,
    );
    assert.doesNotMatch(
      await review.locator(".review-status").innerText(),
      /11\.147528/,
    );
    await shot(page, "statement-review-" + width);
    await page.goto(
      site.url + "?lang=" + lang + "&agent=daybook-journal.eth&chain=11155111",
    );
    await page.locator("#import-dialog[open]").waitFor();
    assert.equal(
      await page.locator("#lookup").inputValue(),
      "daybook-journal.eth",
    );
    assert.equal(await page.locator("#chain").inputValue(), "11155111");
    assert.equal(await page.locator("#discover-journal").isHidden(), true);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      width,
      lang,
      scheme,
      "receipt, signature, review, mainnet, same-amount comparison, address labels, evidence links and layout",
    );
    await page.close();
  }
} finally {
  await browser.close();
  await site.close();
}
