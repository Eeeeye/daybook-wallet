import assert from "node:assert/strict";
import test from "node:test";
import { AbiCoder, zeroPadValue } from "ethers";
import { describe, topic } from "../src/ledger.mjs";
import { loadTransaction } from "../src/network.mjs";

const hash = "0x" + "11".repeat(32);
const blockHash = "0x" + "22".repeat(32);
const from = "0x" + "a1".repeat(20);
const to = "0x" + "b2".repeat(20);
const token = "0x" + "c3".repeat(20);
const blockNumber = "0x100";
const position = { transactionHash: hash, blockHash, blockNumber };
const abi = AbiCoder.defaultAbiCoder();

function responses() {
  return {
    eth_chainId: "0x1",
    eth_getTransactionByHash: {
      hash,
      blockHash,
      blockNumber,
      transactionIndex: "0x0",
      type: "0x2",
      from,
      to,
      value: "0x0",
      input: "0xa9059cbb",
      maxFeePerGas: "0x100",
    },
    eth_getTransactionReceipt: {
      ...position,
      transactionIndex: "0x0",
      from,
      to,
      status: "0x1",
      gasUsed: "0x5208",
      effectiveGasPrice: "0x3",
      logs: [
        {
          ...position,
          logIndex: "0x0",
          address: token,
          topics: [
            topic.transfer,
            zeroPadValue(from, 32),
            zeroPadValue(to, 32),
          ],
          data: abi.encode(["uint256"], [12345n]),
        },
      ],
    },
    eth_getBlockByNumber: {
      hash: blockHash,
      number: blockNumber,
      timestamp: "0x65",
      transactions: [hash],
    },
    trace_transaction: [
      {
        ...position,
        type: "call",
        action: { from, to, value: "0x0", callType: "call" },
        traceAddress: [],
        subtraces: 0,
      },
    ],
  };
}
function install(
  t,
  data,
  explorer = () => new Response(null, { status: 503 }),
) {
  return t.mock.method(globalThis, "fetch", async (url, options) => {
    if (!options.body) return explorer(url, options.signal);
    const { method, params } = JSON.parse(options.body);
    let result = data[method];
    if (method === "eth_call") {
      assert.equal(params[0].to, token);
      assert.equal(params[1], blockNumber);
      result =
        params[0].data === "0x313ce567"
          ? abi.encode(["uint8"], [2])
          : abi.encode(["string"], ["TEST"]);
    }
    return Response.json({ jsonrpc: "2.0", id: 1, result });
  });
}
function stall(signal) {
  return new Promise((_, reject) => {
    signal.throwIfAborted();
    signal.addEventListener("abort", () => reject(signal.reason), {
      once: true,
    });
  });
}

test("a stalled indexer cannot block an unrelated ERC-20 hash or change the fee", async (t) => {
  let explorerSignal;
  install(t, responses(), (_url, signal) => {
    explorerSignal = signal;
    return stall(signal);
  });
  const record = await loadTransaction(1, hash);
  assert.ok(explorerSignal.aborted);
  assert.equal(record.blockHash, blockHash);
  assert.equal(record.time, "1970-01-01T00:01:41.000Z");
  assert.equal(record.fee, "63000");
  assert.equal(record.nativeComplete, true);
  assert.deepEqual(record.tokens[token], { decimals: "2", symbol: "TEST" });
  assert.deepEqual(
    describe(record, to).incoming.map((v) => v.amount),
    [12345n],
  );
});

test("a reverted blob transaction accounts for execution and blob fees only", async (t) => {
  const data = responses();
  data.eth_getTransactionByHash.type = "0x3";
  Object.assign(data.eth_getTransactionReceipt, {
    status: "0x0",
    blobGasUsed: "0x20000",
    blobGasPrice: "0x2",
    logs: [],
  });
  const fetch = install(t, data);
  const record = await loadTransaction(1, hash);
  const entry = describe(record, from);
  assert.equal(entry.kind, "failed");
  assert.equal(entry.fee, 325144n);
  assert.deepEqual(entry.changes, []);
  assert.ok(
    !fetch.mock.calls.some(({ arguments: [, opts] }) =>
      opts.body?.includes("trace_transaction"),
    ),
  );
  delete data.eth_getTransactionReceipt.blobGasPrice;
  assert.equal((await loadTransaction(1, hash)).fee, null);
});

test("a receipt from a different block or sender cannot populate the ledger", async (t) => {
  const data = responses();
  install(t, data);
  data.eth_getTransactionReceipt.from = token;
  await assert.rejects(loadTransaction(1, hash), /inconsistent/);
  data.eth_getTransactionReceipt.from = from;
  data.eth_getBlockByNumber.transactions = [];
  await assert.rejects(loadTransaction(1, hash), /inconsistent/);
  data.eth_getBlockByNumber.transactions = [hash];
  data.eth_getTransactionReceipt.blockHash = "0x" + "33".repeat(32);
  await assert.rejects(loadTransaction(1, hash), /inconsistent/);
});

test("unavailable call traces preserve a partial receipt and confirmed gas", async (t) => {
  const data = responses();
  data.trace_transaction = null;
  install(t, data);
  const record = await loadTransaction(1, hash);
  assert.equal(record.nativeComplete, false);
  assert.equal(describe(record, from).kind, "partial");
  assert.equal(record.fee, "63000");
});

test("pending and missing hashes remain distinct, and a wrong chain cannot answer", async (t) => {
  const data = responses();
  data.eth_getTransactionReceipt = null;
  data.eth_getTransactionByHash.blockNumber = null;
  install(t, data, () => new Response(null, { status: 404 }));
  await assert.rejects(loadTransaction(1, hash), /pending/);
  data.eth_getTransactionByHash = null;
  await assert.rejects(loadTransaction(1, hash), /missing/);
  data.eth_chainId = "0xaa36a7";
  await assert.rejects(loadTransaction(1, hash), /network/);
});

test("canceling the import also cancels pending source reads", async (t) => {
  const calls = t.mock.method(globalThis, "fetch", (_url, { signal }) =>
    stall(signal),
  );
  const stop = new AbortController();
  const importing = loadTransaction(1, hash, stop.signal);
  stop.abort(Error("changed transaction"));
  await assert.rejects(importing, /changed transaction/);
  assert.ok(
    calls.mock.calls.every(
      ({ arguments: [, options] }) => options.signal.aborted,
    ),
  );
});
