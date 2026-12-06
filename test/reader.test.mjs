import test from "node:test";
import assert from "node:assert/strict";
import demo from "../src/example.json" with { type: "json" };
import real from "../src/mainnet.json" with { type: "json" };
import { describe, networks } from "../src/ledger.mjs";
import { discoverJournal, investigate, trustedAdvice } from "../src/reader.mjs";
import journalCard from "../public/agent.json" with { type: "json" };
import { compact, legacyTraces, rpcLogs, rpcTraces } from "../src/network.mjs";
import { journalRows, statement } from "../src/statement.mjs";
const row = describe(demo.records[3], demo.wallet),
  file = demo.discoverable;
test("ENS discovery opens the journal on the origin published by the named agent", async () => {
  const profile = {
    name: journalCard.name,
    address: file.signer,
    chain: 11155111,
    block: 123456,
    endpoint: "https://eeeeye.github.io/daybook-wallet/agent.json",
  };
  const endpoint = async (name, chain) => {
    assert.equal(name, profile.name);
    assert.equal(chain, profile.chain);
    return profile;
  };
  const read = async (location) => {
    assert.equal(location, profile.endpoint);
    return journalCard;
  };
  const agent = await discoverJournal(profile.name, profile.chain, {
    endpoint,
    read,
  });
  assert.equal(agent.journal, "https://eeeeye.github.io/daybook-wallet/");
  assert.equal(agent.block, profile.block);
  for (const bad of [
    { ...journalCard, name: "other.eth" },
    {
      ...journalCard,
      daybook: {
        ...journalCard.daybook,
        journal: "https://different.example/",
      },
    },
  ]) {
    await assert.rejects(
      discoverJournal(profile.name, profile.chain, {
        endpoint,
        read: async () => bad,
      }),
      /issuer|nodirectory/,
    );
  }
  await assert.rejects(
    discoverJournal(profile.name, profile.chain, {
      endpoint: async () => ({ ...profile, address: "0x" + "0".repeat(40) }),
      read,
    }),
    /nodirectory/,
  );
});
const resolver = {
  identity: async () => ({
    confirmed: true,
    address: file.signer,
    name: "travel.eth",
  }),
  endpoint: async () => ({
    address: file.signer,
    endpoint: "https://receipts.example.org/card.json",
  }),
};
test("discovery changes only the unexplained reimbursement and keeps the receipt evidence", async () => {
  const trace = [];
  const found = await investigate(row, {
    exampleIssuer: file,
    onStep: (s) => trace.push(s),
  });
  assert.deepEqual(trace, ["source", "document"]);
  const w = {
    chain: 1,
    wallet: demo.wallet,
    records: demo.records,
    issuers: {
      [demo.records[0].hash]: { advice: demo.advice, signer: demo.studio },
      [row.raw.hash]: found,
    },
  };
  const stats = statement(journalRows(w, {})).parts.get(networks[1].usdc);
  assert.equal(stats.work, 1100000000n);
  assert.equal(stats.reimbursement, 220000000n);
  assert.equal(stats.unknown, 0n);
});
test("a directory discovered via ENS must stay on origin and prove the payment", async () => {
  const visited = [];
  const found = await investigate(row, {
    ...resolver,
    read: async (url) => {
      visited.push(url);
      return visited.length === 1
        ? { name: "travel.eth", daybook: { receipts: "./paid/" } }
        : file.advice;
    },
  });
  assert.equal(found.signer, file.signer);
  assert.equal(
    visited[1],
    "https://receipts.example.org/paid/" + row.raw.hash + ".json",
  );
  await assert.rejects(
    investigate(row, {
      ...resolver,
      read: async () => ({
        name: "travel.eth",
        daybook: { receipts: "https://other.example.org/" },
      }),
    }),
    /issuer/,
  );
  await assert.rejects(
    investigate(row, {
      ...resolver,
      identity: async () => ({ confirmed: false }),
    }),
    /noidentity/,
  );
  await assert.rejects(
    investigate(row, {
      ...resolver,
      endpoint: async () => ({
        address: demo.wallet,
        endpoint: "https://incorrect.example/",
      }),
    }),
    /mismatch/,
  );
  assert.throws(() => trustedAdvice(row, demo.advice, demo.studio), /mismatch/);
});
test("failed trace retrieval cannot create phantom income; partial pages cannot mix blocks", () => {
  const tx = {
    hash: real.hash,
    block_number: real.block,
    timestamp: real.time,
    status: "ok",
    from: { hash: real.from },
    to: { hash: real.to },
    value: real.value,
    fee: { type: "actual", value: real.fee },
  };
  const log = { block_number: real.block + 1, transaction_hash: real.hash };
  assert.throws(() => compact(1, tx, [log], [], []), /inconsistent/);
  const traces = legacyTraces({
    status: "1",
    result: [
      {
        blockNumber: String(real.block),
        transactionHash: real.hash,
        index: "5",
        isError: "0",
        type: "delegatecall",
        from: real.from,
        to: real.to,
        value: "1000",
      },
    ],
  });
  assert.equal(compact(1, tx, [], [], traces).native.length, 0);
});
test("the fallback trace accepts a complete tree and discards reverted and delegated ETH", () => {
  const tx = { hash: real.hash, block_number: real.block, status: "ok" };
  const frame = {
    type: "call",
    transactionHash: real.hash,
    blockHash: "0x" + "a".repeat(64),
    blockNumber: real.block,
    traceAddress: [],
    subtraces: 0,
    action: { from: real.from, to: real.to, callType: "call", value: "0xf" },
  };
  const tree = [
    { ...frame, subtraces: 3 },
    { ...frame, traceAddress: [0], subtraces: 1, error: "Reverted" },
    { ...frame, traceAddress: [0, 0] },
    {
      ...frame,
      traceAddress: [1],
      action: { ...frame.action, callType: "delegatecall" },
    },
    { ...frame, traceAddress: [2] },
  ];
  const transfers = rpcTraces(tree.toReversed(), tx);
  assert.deepEqual(
    transfers.map((t) => [t.from, t.to, t.value]),
    [[real.from, real.to, "15"]],
  );
  assert.throws(() => rpcTraces(tree.slice(0, -1), tx), /traces/);
  assert.throws(
    () => rpcTraces([frame, { ...frame, traceAddress: [1] }], tx),
    /traces/,
  );
  assert.throws(
    () => rpcTraces([{ ...frame, blockNumber: real.block + 1 }], tx),
    /traces/,
  );
});
test("complete RPC receipts keep bulk transfers beyond a single page and reject a different block", () => {
  const envelope = { hash: real.hash, block_number: real.block, status: "ok" };
  const blockHash = "0x" + "a".repeat(64),
    blockNumber = "0x" + real.block.toString(16);
  const log = {
    transactionHash: real.hash,
    blockNumber,
    blockHash,
    address: real.to,
    topics: [],
    data: "0x",
    logIndex: "0x0",
  };
  const receipt = {
    transactionHash: real.hash,
    blockNumber,
    blockHash,
    status: "0x1",
    logs: Array.from({ length: 251 }, (_, i) => ({
      ...log,
      logIndex: "0x" + i.toString(16),
    })),
  };
  assert.equal(rpcLogs(receipt, envelope).at(-1).index, 250);
  assert.throws(
    () =>
      rpcLogs(
        { ...receipt, logs: [{ ...log, blockHash: real.hash }] },
        envelope,
      ),
    /inconsistent/,
  );
  assert.throws(
    () => rpcLogs({ ...receipt, status: "0x0" }, envelope),
    /inconsistent/,
  );
});
