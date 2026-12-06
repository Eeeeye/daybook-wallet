import test from "node:test";
import assert from "node:assert/strict";
import deposits from "../src/deposits.json" with { type: "json" };
import { networks, short } from "../src/ledger.mjs";
import { journalRows, statement } from "../src/statement.mjs";
import {
  addressAbbreviations,
  flowAmounts,
  paymentGroups,
  paymentParty,
  similarDeposits,
} from "../src/relationships.mjs";
import { answerQuestion } from "../src/questions.mjs";

const rows = journalRows({ chain: 1, ...deposits }, {});
const [other, actual] = rows;
const officialSender = "0x5009e9b9058f9a7aad42d01ffe3d8e94788fb01e";
const differentSender = "0x5009bdb9c4f4ecdb33b9b3d995b62d94788fb01e";
const hash = "0x" + "1".repeat(64);

test("mainnet receipts have the same displayed amount and shortened sender, but differ in both full addresses and token contracts", () => {
  assert.deepEqual(rows.map(paymentParty), [differentSender, officialSender]);
  assert.equal(short(differentSender), short(officialSender));
  assert.notEqual(
    addressAbbreviations(rows).get(differentSender),
    addressAbbreviations(rows).get(officialSender),
  );
  assert.equal(
    addressAbbreviations([actual]).get(officialSender),
    short(officialSender),
  );
  assert.equal(actual.incoming[0].id, networks[1].usdc);
  assert.equal(
    other.incoming[0].id,
    "0x3533f5ecf08bf580ebe8532bcd0aaeed9cc6724c",
  );
  assert.deepEqual(
    rows.map((e) => e.incoming[0].amount),
    [11147528n, 11147528n],
  );
  assert.equal(statement(rows).parts.get(networks[1].usdc).unknown, 11147528n);
  assert.equal(similarDeposits(rows).length, 1);
  assert.deepEqual(flowAmounts([actual], "received"), ["11.147528 USDC"]);
});

test("similar-deposit suggestions require two contracts, different full senders, same wallet, day and amount", () => {
  for (const changed of [
    { ...other, counterparties: actual.counterparties },
    { ...other, category: "own" },
    { ...other, raw: { ...other.raw, time: "2026-06-23T11:16:23Z" } },
    { ...other, owner: officialSender },
    { ...other, incoming: [{ ...other.incoming[0], amount: 11147527n }] },
    {
      ...other,
      incoming: [
        { ...other.incoming[0], id: networks[1].usdc, symbol: "USDC" },
      ],
    },
    { ...other, incoming: [{ ...other.incoming[0], symbol: "USDT" }] },
  ])
    assert.deepEqual(similarDeposits([actual, changed]), []);
});

test("answers explain the exact attributable USDC in two languages and count one genuine receipt once", () => {
  const extra = { ...other, raw: { ...other.raw, hash } };
  for (const [question, lang] of [
    ["Why do two deposits look the same?", "en"],
    ["这两笔来款为什么看起来一样？", "zh"],
  ]) {
    const result = answerQuestion(question, [actual, other, extra], lang);
    assert.match(result.text, /11\.147528 USDC/);
    assert.deepEqual(
      new Set(result.hashes),
      new Set([actual.raw.hash, other.raw.hash, hash]),
    );
    assert.match(
      result.text,
      lang === "en" ? /contribution is zero/ : /金额为 0/,
    );
  }
});

test("repeated ordinary payments group by full sender without assigning purpose or merging neighboring addresses", () => {
  assert.equal(paymentGroups(rows).length, 2);
  const extra = { ...actual, raw: { ...actual.raw, hash } };
  const values = [
    ...rows,
    extra,
    { ...actual, category: "own" },
    { ...actual, kind: "swap" },
  ];
  const [group] = paymentGroups(values);
  assert.equal(group.address, officialSender);
  assert.equal(group.received.length, 2);
  const result = answerQuestion(
    "Who paid me more than once?",
    values,
    "en",
    (a) => (a === officialSender ? "Travel friend" : a),
  );
  assert.match(result.text, /Travel friend sent 2 payments/);
  assert.deepEqual(new Set(result.hashes), new Set([actual.raw.hash, hash]));
  assert.deepEqual(answerQuestion("谁给我转过不止一次", rows, "zh").hashes, []);
});

test("contact questions in English and Chinese use exact addresses, labels or ENS and only the selected period", () => {
  const nameFor = (a) => (a === officialSender ? "June payer" : "June payer 2");
  const otherNames = (a) =>
    a === officialSender ? ["六月来款人", "verified.eth"] : ["六月来款人二"];
  for (const q of [
    "How much USDC did June payer send me?",
    "How much did I receive from June payer in USDC?",
    "六月来款人给我转了多少 USDC？",
    "我从 verified.eth 收到了多少 USDC？",
    "How much USDC did I receive from " + officialSender + "?",
  ]) {
    const r = answerQuestion(q, rows, "en", nameFor, rows, otherNames);
    assert.match(r.text, /11\.147528 USDC/);
    assert.deepEqual(r.hashes, [actual.raw.hash], q);
  }
  const none = answerQuestion(
    "How much USDC did June payer send me?",
    [other],
    "en",
    nameFor,
    rows,
  );
  assert.deepEqual(none.hashes, []);
  assert.match(none.text, /No USDC incoming/);
  const outgoing = journalRows(
    { chain: 1, wallet: officialSender, records: [actual.raw] },
    {},
  );
  const sent = answerQuestion(
    "我给六月朋友转了多少 USDC？",
    outgoing,
    "zh",
    () => "六月朋友",
  );
  assert.match(sent.text, /支出合计 11\.147528 USDC/);
  assert.deepEqual(sent.hashes, [actual.raw.hash]);
});

test("ambiguous and unknown named contacts never inherit the entire wallet, and a local label cannot override a literal address", () => {
  const label = () => "Same friend";
  for (const ask of ["Same friend", short(officialSender)]) {
    const reply = answerQuestion(
      "How much USDC did " + ask + " send me?",
      rows,
      "en",
      label,
    );
    assert.deepEqual(reply.hashes, []);
    assert.match(reply.text, /multiple addresses/);
  }
  const missing = answerQuestion(
    "我从小王同事收到了多少 USDC？",
    rows,
    "zh",
    () => "小王",
  );
  assert.deepEqual(missing.hashes, []);
  assert.match(missing.text, /找不到/);
  const exact = answerQuestion(
    "How much did " + officialSender + " send me?",
    rows,
    "en",
    () => officialSender,
  );
  assert.deepEqual(exact.hashes, [actual.raw.hash]);
  const count = answerQuestion(
    "How many USDC payments did I receive from PAYER?",
    rows,
    "en",
    (a) => (a === officialSender ? "PAYER" : "Someone else"),
  );
  assert.match(count.text, /1 USDC payment from PAYER/);
  const inChinese = answerQuestion("六月朋友给我转过几次？", rows, "zh", (a) =>
    a === officialSender ? "六月朋友" : "朋友甲",
  );
  assert.match(inChinese.text, /1 笔/);
});
