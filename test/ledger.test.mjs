import test from "node:test";
import assert from "node:assert/strict";
import example from "../src/example.json" with { type: "json" };
import real from "../src/mainnet.json" with { type: "json" };
import { describe, quantity, networks } from "../src/ledger.mjs";
import { checkAdvice } from "../src/advice.mjs";
import { journalRows, statement, noteKey } from "../src/statement.mjs";
import { legacyTraces } from "../src/network.mjs";
const workspace = {
  chain: 1,
  wallet: example.wallet,
  example: true,
  records: example.records,
  issuers: {
    [example.advice.message.transactionHash]: {
      advice: example.advice,
      signer: example.studio,
    },
  },
};
test("real Ethereum receipt separates an exact swap from its gas", () => {
  const e = describe(real, real.from);
  assert.equal(e.kind, "swap");
  assert.equal(e.outgoing[0].amount, -250000000000000000n);
  assert.equal(e.incoming[0].amount, 1713487n);
  assert.equal(e.fee, 9308250000000000n);
  assert.equal(e.pools[0].pool, "0x4585fe77225b41b697c938b018e2ac67ac5a20c0");
  assert.equal(e.pools[0].fee, 500);
  assert.equal(statement([e]).amounts.length, 0);
});
test("matching event topics alone do not authenticate another exchange", () => {
  const altered = structuredClone(real);
  const fake = "0x1111111111111111111111111111111111111111";
  altered.logs.at(-1).address = fake;
  assert.equal(describe(altered, real.from).pools.length, 0);
  assert.equal(describe(altered, real.from).kind, "activity");
});
test("native receipts identify the actual paying contract in a relayed transfer", () => {
  const raw = {
    ...real,
    from: example.studio,
    to: real.to,
    value: "0",
    logs: [],
    nativeComplete: true,
    native: [{ from: real.to, to: example.wallet, amount: "10" }],
  };
  const e = describe(raw, example.wallet);
  assert.equal(e.kind, "received");
  assert.equal(e.incoming[0].amount, 10n);
  assert.deepEqual(e.counterparties, [real.to]);
});
test("a signed purpose is bound to recipient, hash, token and amount", () => {
  const raw = example.records[0];
  const e = describe(raw, example.wallet);
  assert.equal(
    checkAdvice(e, example.advice, example.studio).work,
    1100000000n,
  );
  for (const mutation of [
    (a) => (a.message.memo = "Bonus"),
    (a) => (a.message.amount = "100"),
    (a) => (a.message.reimbursement = "0"),
    (a) => (a.message.recipient = real.from),
    (a) => (a.message.transactionHash = real.hash),
  ]) {
    const copy = structuredClone(example.advice);
    mutation(copy);
    assert.equal(checkAdvice(e, copy, example.studio), null);
  }
  assert.equal(checkAdvice(e, example.advice, real.from), null);
});
test("income, repayment, unknown funds and conversions reconcile without a duplicate", () => {
  const rows = journalRows(workspace, {}),
    p = statement(rows);
  assert.equal(rows.length, 6);
  assert.equal(p.conversions, 1);
  const cash = p.parts.get(networks[1].usdc);
  assert.deepEqual(
    [cash.work, cash.reimbursement, cash.unknown],
    [1100000000n, 140000000n, 80000000n],
  );
  assert.equal(p.amounts[0].received, 1320000000n);
  const key = noteKey(workspace, example.records[3].hash);
  const reviewed = statement(
    journalRows(workspace, { [key]: { category: "reimbursement", memo: "" } }),
  );
  assert.equal(reviewed.parts.get(networks[1].usdc).reimbursement, 220000000n);
});
test("duplicates, changes in perspective, own transfers and approvals", () => {
  const dup = {
    ...workspace,
    records: [...example.records, example.records[0]],
  };
  assert.equal(journalRows(dup, {}).length, 6);
  const key = noteKey(workspace, example.records[3].hash);
  const rows = journalRows(workspace, { [key]: { category: "own" } });
  assert.equal(statement(rows).amounts[0].received, 1240000000n);
  assert.deepEqual(
    describe(example.records.at(-1), example.wallet).changes,
    [],
  );
  assert.equal(describe(real, example.wallet).relevant, false);
});
test("a reverted transaction only costs the sender gas; missing internal values stay unknown", () => {
  const revert = describe({ ...real, ok: false }, real.from);
  assert.equal(revert.kind, "failed");
  assert.equal(revert.changes.length, 0);
  const noTrace = describe({ ...real, nativeComplete: false }, real.from);
  assert.equal(noTrace.outgoing.length, 0);
  assert.equal(noTrace.kind, "partial");
  assert.equal(statement([noTrace]).amounts.length, 0);
  assert.throws(() =>
    legacyTraces({ status: "0", message: "bad", result: [] }),
  );
  assert.equal(quantity(1713487n, 8, 8), "0.01713487");
});
