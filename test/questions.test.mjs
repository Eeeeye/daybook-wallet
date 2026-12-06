import test from "node:test";
import assert from "node:assert/strict";
import example from "../src/example.json" with { type: "json" };
import real from "../src/mainnet.json" with { type: "json" };
import { answerQuestion, intent } from "../src/questions.mjs";
import { journalRows, noteKey, statement } from "../src/statement.mjs";
const payment = example.records[3].hash;
const w = {
  wallet: example.wallet,
  chain: 1,
  example: true,
  records: example.records,
  issuers: {
    [example.records[0].hash]: {
      advice: example.advice,
      signer: example.studio,
    },
  },
};
const rows = journalRows(w, {});
test("ordinary English and Chinese questions select accounting tools and leave unrelated topics open", () => {
  for (const [q, k] of [
    ["What did I earn from my job?", "work"],
    ["我一共交了多少手续费？", "fee"],
    ["Which transfers are still unknown?", "review"],
    ["想看看还没分类的来款", "review"],
    ["为什么这笔换币没计入收入？", "swap"],
    ["请问报销退回来了多少？", "reimbursement"],
    ["Where did my money go?", "spent"],
    ["How much actually went on gas?", "fee"],
    ["What is the weather in Paris?", ""],
  ])
    assert.equal(intent(q), k, q);
});
test("the same question changes only after receipt evidence is verified and links to its source", () => {
  const upgraded = journalRows(
      { ...w, issuers: { ...w.issuers, [payment]: example.discoverable } },
      {},
    ),
    q = "Was the 80 USDC my salary?";
  const before = answerQuestion(q, rows, "en"),
    after = answerQuestion(q, upgraded, "en");
  assert.equal(before.pending, payment);
  assert.deepEqual(before.hashes, [payment]);
  assert.match(before.text, /purpose still needs evidence/);
  assert.equal(after.pending, "");
  assert.match(after.text, /0 USDC to work and 80 USDC to reimbursements/);
  assert.deepEqual(after.hashes, [payment]);
  assert.match(
    answerQuestion("我实际的工作收入是多少？", upgraded, "zh").text,
    /1,100 USDC/,
  );
  assert.match(
    answerQuestion("我报销了多少？", upgraded, "zh").text,
    /220 USDC/,
  );
  assert.equal(
    answerQuestion("这 80 USDC 是工资吗？", [...rows, rows[3]], "zh").hashes
      .length,
    2,
  );
  assert.equal(answerQuestion(q, [], "en").hashes.length, 0);
});
test("a note alone leaves missing purpose open and a signed allocation survives an earlier personal label", () => {
  const old = {
    [noteKey(w, payment)]: {
      category: "unknown",
      memo: "Email from last week",
    },
  };
  assert.ok(
    journalRows(w, old).find((e) => e.raw.hash === payment).needsReview,
  );
  old[noteKey(w, payment)].category = "own";
  const signed = journalRows(
    { ...w, issuers: { ...w.issuers, [payment]: example.discoverable } },
    old,
  );
  assert.equal(
    [...statement(signed).parts.values()][0].reimbursement,
    220000000n,
  );
});
test("questions with an exact swap amount or fee cannot turn a period total into a match", () => {
  const historical = journalRows(
    { records: [real], wallet: real.from, chain: 1 },
    {},
  );
  assert.equal(
    answerQuestion("Was 0.25 ETH my gas fee?", historical, "en").hashes.length,
    0,
  );
  assert.equal(
    answerQuestion("Was 0.00930825 ETH my gas fee?", historical, "en")
      .hashes[0],
    real.hash,
  );
  assert.equal(
    answerQuestion("Why wasn't my 0.25 ETH swap counted?", historical, "en")
      .hashes[0],
    real.hash,
  );
  assert.equal(
    answerQuestion("Why wasn't my 20 ETH swap counted?", historical, "en")
      .hashes.length,
    0,
  );
});

test("gross receipts, token-specific sources and evidenced wages remain distinct in a mixed wallet", () => {
  const native = {
    ...example.records[3],
    hash: "0x" + "44".repeat(32),
    from: example.studio,
    to: example.wallet,
    logs: [],
    native: [],
    nativeComplete: true,
    value: "130740000000000",
  };
  const impostor = {
    ...example.records[3],
    hash: "0x" + "55".repeat(32),
    logs: example.records[3].logs.map((log) => ({
      ...log,
      address: "0x" + "66".repeat(20),
    })),
    tokens: { ["0x" + "66".repeat(20)]: { symbol: "USDC", decimals: "6" } },
  };
  const records = journalRows(
    { ...w, records: [...w.records, native, impostor] },
    {},
  );
  for (const question of [
    "这个月一共收到多少 USDC？",
    "How much USDC did I receive?",
  ]) {
    const a = answerQuestion(question, records, "zh");
    assert.match(a.text, /1,320 USDC/);
    assert.doesNotMatch(a.text, /ETH|0x/);
    assert.deepEqual(
      new Set(a.hashes),
      new Set([payment, example.records[0].hash]),
    );
  }
  const ether = answerQuestion("我收了多少 ETH？", records, "zh");
  assert.match(ether.text, /0\.00013074 ETH/);
  assert.deepEqual(ether.hashes, [native.hash]);
  assert.equal(
    answerQuestion("我收了多少 USDT？", records, "zh").hashes.length,
    0,
  );
  for (const symbol of ["DAI", "USDC.e"]) {
    const absent = answerQuestion(
      `这个月一共收到多少 ${symbol}？`,
      records,
      "zh",
    );
    assert.match(absent.text, /已载入记录中没有/);
    assert.deepEqual(absent.hashes, []);
  }
  assert.match(
    answerQuestion("HOW MUCH USDC DID I RECEIVE?", records, "en").text,
    /1,320 USDC/,
  );
  const payroll = answerQuestion("这个月赚了多少工资？", records, "zh");
  assert.match(payroll.text, /1,100 USDC/);
  assert.deepEqual(payroll.hashes, [example.records[0].hash]);
  const missing = records.map((e) =>
    e.raw.hash === payment ? { ...e, kind: "partial" } : e,
  );
  const coverage = answerQuestion(
    "How much USDC did I receive?",
    missing,
    "en",
  );
  assert.match(coverage.text, /1,240 USDC/);
  assert.match(coverage.text, /transaction details are missing/);
  const own = journalRows(w, {
    [noteKey(w, payment)]: { category: "own", memo: "" },
  });
  assert.match(
    answerQuestion("total incoming payments", own, "en").text,
    /1,240 USDC/,
  );
});
