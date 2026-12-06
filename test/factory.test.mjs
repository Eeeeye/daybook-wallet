import test from "node:test";
import assert from "node:assert/strict";
import { Interface } from "ethers";
import { describe, networks, topic } from "../src/ledger.mjs";
import { verifyPoolAtTrade } from "../src/network.mjs";
import real from "../src/mainnet.json" with { type: "json" };

const pool = describe(real, real.from).pools[0];
const blockHash = "0x" + "a0".repeat(32);
const blockTag = "0x" + real.block.toString(16);
const raw = { ...real, blockHash };
const api = new Interface([
  "function getPool(address,address,uint24) view returns(address)",
  "function getPair(address,address) view returns(address)",
]);

function nodeFor(candidate, mutate = () => {}) {
  const method = candidate.version === 2 ? "getPair" : "getPool";
  const swap = {
    address: candidate.pool,
    blockHash,
    blockNumber: blockTag,
    transactionHash: real.hash,
    logIndex: "0x1",
    topics: [candidate.version === 2 ? topic.v2 : topic.v3],
    data: "0x",
  };
  const response = {
    eth_chainId: "0x1",
    eth_getTransactionReceipt: {
      transactionHash: real.hash,
      status: "0x1",
      blockHash,
      blockNumber: blockTag,
      logs: [swap],
    },
    eth_getBlockByNumber: { hash: blockHash, number: blockTag },
    eth_call: api.encodeFunctionResult(method, [candidate.pool]),
  };
  mutate(response);
  return async (_node, rpc, params) => {
    if (rpc === "eth_call") {
      assert.equal(
        params[0].to,
        candidate.version === 2 ? networks[1].v2 : networks[1].v3,
      );
      assert.equal(params[1], blockTag);
      assert.equal(api.parseTransaction({ data: params[0].data }).name, method);
    }
    if (rpc === "eth_getBlockByNumber")
      assert.deepEqual(params, [blockTag, false]);
    return response[rpc];
  };
}
test("queries v3 getPool and v2 getPair at the execution block", async () => {
  for (const candidate of [pool, { ...pool, version: 2, fee: null }]) {
    const proof = await verifyPoolAtTrade(
      raw,
      candidate,
      null,
      nodeFor(candidate),
    );
    assert.equal(proof.pool, candidate.pool);
    assert.equal(proof.blockHash, blockHash);
    assert.equal(proof.method, candidate.version === 2 ? "getPair" : "getPool");
  }
});
test("a wrong network, log emitter, factory return or canonical block invalidates a pool proof", async () => {
  const other = "0x" + "21".repeat(20);
  for (const change of [
    (data) => {
      data.eth_chainId = "0xaa36a7";
    },
    (data) => {
      data.eth_getTransactionReceipt.logs[0].address = other;
    },
    (data) => {
      data.eth_getTransactionReceipt.logs[0].topics = [topic.v2];
    },
    (data) => {
      data.eth_call = api.encodeFunctionResult("getPool", [other]);
    },
    (data) => {
      data.eth_getBlockByNumber.hash = "0x" + "ab".repeat(32);
    },
  ])
    await assert.rejects(
      verifyPoolAtTrade(raw, pool, null, nodeFor(pool, change)),
      /inconsistent/,
    );
});
test("a public archive outage produces an unavailable proof", async () => {
  await assert.rejects(
    verifyPoolAtTrade(raw, pool, null, async () => {
      throw Error("network");
    }),
    /network/,
  );
});
