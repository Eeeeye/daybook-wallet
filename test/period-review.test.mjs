import test from "node:test";
import assert from "node:assert/strict";
import deposits from "../src/deposits.json" with { type: "json" };
import swap from "../src/mainnet.json" with { type: "json" };
import { journalRows } from "../src/statement.mjs";
import { planPeriodReview, verifyReviewItem } from "../src/period-review.mjs";

const depositRows = journalRows({ chain: 1, ...deposits }, {});
const [other, usdc] = depositRows;
const [trade] = journalRows(
  { chain: 1, wallet: swap.from, records: [swap] },
  {},
);

test("repeated lookalikes share one USDC check and keep its purpose unresolved", () => {
  const extra = {
    ...other,
    raw: { ...other.raw, hash: "0x" + "f".repeat(64) },
  };
  const { checks, pending } = planPeriodReview([usdc, other, extra]);
  assert.equal(checks.length, 3);
  assert.equal(new Set(checks.map((c) => c.row.raw.hash)).size, 3);
  assert.deepEqual(pending, [usdc]);
  assert.deepEqual(planPeriodReview([usdc]), { checks: [], pending: [usdc] });
});

test("chooses the historical pool only for a wallet-linked trade, once per pool", async () => {
  const twice = { ...trade, pools: [...trade.pools, ...trade.pools] };
  const { checks, pending } = planPeriodReview([twice]);
  assert.deepEqual(pending, []);
  assert.equal(checks.length, 1);
  const result = await verifyReviewItem(checks[0], undefined, {
    async verifyPoolAtTrade(raw, pool) {
      assert.equal(raw.hash, swap.hash);
      return { pool: pool.pool, block: raw.block, method: "getPool" };
    },
  });
  assert.equal(result.status, "verified");
  assert.equal(result.block, 12992661);
  assert.ok(result.receipt.endsWith(swap.hash));
  assert.equal(
    planPeriodReview([{ ...trade, kind: "partial" }]).checks.length,
    0,
  );
});

test("keeps zero USDC, a conflicting response and an offline node distinct", async () => {
  const item = { type: "usdc", row: other };
  const verify = (fn) =>
    verifyReviewItem(item, undefined, { liveUsdcChange: fn });
  assert.equal((await verify(async () => 0n)).usdc, "0");
  assert.equal((await verify(async () => 5n)).status, "conflict");
  const unavailable = await verify(async () => {
    throw Error("network");
  });
  assert.equal(unavailable.status, "unavailable");
  assert.equal(unavailable.usdc, undefined);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    verifyReviewItem(item, controller.signal, {
      liveUsdcChange: async () => controller.signal.throwIfAborted(),
    }),
    { name: "AbortError" },
  );
});
