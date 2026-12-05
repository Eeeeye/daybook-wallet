import test from "node:test";
import assert from "node:assert/strict";
import example from "../src/example.json" with { type: "json" };
import { journalRows } from "../src/statement.mjs";
import { matchReference } from "../src/match.mjs";
const rows = journalRows(
  { wallet: example.wallet, records: example.records, chain: 1 },
  {},
);
test("finds an ordinary payment message with an exact token amount, direction and optional UTC date", () => {
  const hash = example.records[3].hash;
  for (const message of [
    "80 USDC.",
    "Train fare · USDC 80.000000 · 2026-12-03",
    "报销 80 USDC " + hash,
  ])
    assert.deepEqual(
      matchReference(message, rows, "received").map((e) => e.raw.hash),
      [hash],
    );
  assert.deepEqual(matchReference("80 USDC 2026-12-04", rows, "received"), []);
  assert.deepEqual(matchReference("80 USDC", rows, "sent"), []);
  assert.deepEqual(matchReference("372.48 USDC", rows, "received"), []);
  assert.throws(
    () => matchReference("80 USDC and 81 USDC", rows, "received"),
    /singleamount/,
  );
  assert.throws(
    () => matchReference("80 USDC.e", rows, "received"),
    /singleamount/,
  );
  assert.equal(
    matchReference("80 USDC", [rows[3], rows[3]], "received").length,
    2,
  );
});
