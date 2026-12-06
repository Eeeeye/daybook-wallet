import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { readBlockBalances, reconcileBlockLogs, reconcileUSDC } from "../src/balance.mjs";
import { networks, topic } from "../src/ledger.mjs";
import { discoverJournal } from "../src/reader.mjs";

const word = amount => "0x" + BigInt(amount).toString(16).padStart(64, "0");
const wallet = "0x" + "1".repeat(40), other = "0x" + "2".repeat(40);
const raw = { block: 100, blockHash: word(100), hash: word(1) };
const header = { number: "0x64", hash: raw.blockHash, parentHash: word(99), transactions: [raw.hash, word(2)] };
function transfer(index, hash, from, to, units) {
  return { blockNumber: "0x64", blockHash: raw.blockHash, address: networks[1].usdc,
    topics: [topic.transfer, word(from), word(to)], logIndex: "0x" + index.toString(16),
    transactionHash: hash, data: word(units) };
}
const sent = transfer(0, raw.hash, wallet, other, 200);
const received = transfer(1, word(2), other, wallet, 75);
const self = transfer(2, raw.hash, wallet, wallet, 55);
function rpc({ after = 875, latest = header } = {}) {
  let headers = 0;
  return async (_node, method, params) => {
    switch (method) {
      case "eth_chainId": return "0x1";
      case "eth_getBlockByNumber": return headers++ === 0 ? header : latest;
      case "eth_call": {
        assert.equal(params[0].to, networks[1].usdc);
        assert.ok(params[0].data.startsWith("0x70a08231"));
        assert.ok(["0x63", "0x64"].includes(params[1]));
        return word(params[1] === "0x63" ? 1000 : after);
      }
      case "eth_getLogs": {
        const filter = params[0];
        assert.equal(filter.fromBlock, "0x64");
        assert.equal(filter.toBlock, "0x64");
        return filter.topics[1] === null ? [self, received] : [self, sent];
      }
      default: throw Error(method);
    }
  };
}
test("separates other transactions in the block and deduplicates both sides of a self-transfer", async () => {
  const proof = await readBlockBalances(raw, wallet, -200n, undefined, rpc());
  assert.equal(proof.status, "balanced");
  assert.deepEqual([proof.opening, proof.selected, proof.other, proof.closing, proof.residual], ["1000", "-200", "75", "875", "0"]);
  assert.deepEqual(proof.others, [{hash: word(2), units: "75"}]);
  assert.equal(proof.openingHash, header.parentHash);
});
test("inconsistent balances, receipt deltas, log identity and a changed block remain unverified", async () => {
  assert.equal((await readBlockBalances(raw, wallet, -199n, null, rpc())).status, "conflict");
  assert.equal((await readBlockBalances(raw, wallet, -200n, null, rpc({ after: 874 }))).residual, "-1");
  assert.equal((await readBlockBalances(raw, wallet, -200n, null, rpc({ latest: {...header, hash: word(102)} }))).status, "conflict");
  assert.throws(() => reconcileBlockLogs(raw, wallet, [self], [{...self, data: word(16)}]), /inconsistent/);
  assert.throws(() => reconcileBlockLogs(raw, wallet, [sent], [{...received, blockHash: word(90)}]), /inconsistent/);
});
test("an unavailable archive does not fabricate a zero opening balance", async () => {
  const state = await readBlockBalances(raw, wallet, -200n, null, async () => { throw Error("network"); });
  assert.deepEqual(state, { status: "unavailable" });
});
test("a separate USDC transfer alongside a real pool exchange cannot be reported as zero external payment", async () => {
  const pool = "0xb4e16d0168e52d35cacd2c6185b44281ec28c9dc";
  const traded = transfer(0, raw.hash, wallet, pool, 200);
  const bought = { ...transfer(1, raw.hash, pool, wallet, 80), address: networks[1].weth };
  const swap = { address: pool, topics: [topic.v2, word(wallet), word(wallet)], data: word(200) + word(0).slice(2) + word(0).slice(2) + word(80).slice(2) };
  const record = { ...raw, chain: 1, from: wallet, to: pool, value: "0", fee: "5", ok: true,
    nativeComplete: true, native: [], tokens: {}, logs: [traded, bought, swap] };
  const read = () => reconcileUSDC({wallet, transaction: raw.hash}, {
    load: async () => record, balances: async () => ({status: "balanced", closingHash: raw.blockHash}),
    poolProof: async () => ({pool, method: "getPair", blockHash: raw.blockHash}),
  });
  const simple = await read();
  assert.equal(simple.status, "verified");
  assert.equal(simple.externalUsdcPaid, "0");
  assert.deepEqual(simple.uniswap.counterAssets.map(x => [x.symbol, x.units]), [["WETH", "80"]]);
  record.logs.push({ ...transfer(4, raw.hash, other, wallet, 3), address: networks[1].weth });
  const withSeparateDeposit = await read();
  assert.equal(withSeparateDeposit.uniswap.counterAssets[0].units, "80");
  assert.equal(withSeparateDeposit.changes.find(x => x.symbol === "WETH").units, "83");
  record.logs.push(transfer(3, raw.hash, wallet, other, 40));
  const mixed = await read();
  assert.equal(mixed.status, "partial");
  assert.equal(mixed.uniswap.status, "verified");
  assert.equal(mixed.externalUsdcPaid, null);
  assert.equal(mixed.transactionUnits, "-240");
});
test("ENS discovery grants the declared mainnet action only on the name owner's published origin", async () => {
  const card = JSON.parse(await readFile(new URL("../public/agent.json", import.meta.url), "utf8"));
  const endpoint = async () => ({ address: wallet, name: card.name, endpoint: "https://agent.example.org/daybook/agent.json" });
  const discover = async () => discoverJournal(card.name, 11155111, { endpoint, read: async () => card });
  const action = card.daybook.actions.reconcileUSDC;
  assert.deepEqual((await discover()).balanceAction, {
    web: "https://agent.example.org/daybook/balance.html", module: "https://agent.example.org/daybook/actions/reconcile-usdc.js",
  });
  for (const module of ["https://other.example.org/code.js", "http://agent.example.org/code.js", "file:///bad", "./code.js?v=2"]) {
    action.module = module;
    const found = await discover();
    assert.equal(found.balanceAction, null);
    assert.equal(found.journal, "https://agent.example.org/daybook/");
  }
  action.module = "./actions/reconcile-usdc.js";
  action.chainId = 11155111;
  assert.equal((await discover()).balanceAction, null);
});
