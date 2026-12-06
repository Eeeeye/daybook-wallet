import { decodeBytes32String, getAddress, Interface } from "ethers";
import { nextHistoryPage } from "./history.mjs";
import { knownAsset, lower, networks, validHash, topic } from "./ledger.mjs";

const addr = (v) => lower(typeof v === "string" ? v : v?.hash);
const intString = (v) => (/^\d+$/.test(String(v)) ? String(v) : null);
export function compact(chain, tx, logs, tokenRows, traces) {
  if (
    !networks[chain] ||
    !validHash(tx?.hash) ||
    !tx.block_number ||
    !["ok", "error"].includes(tx.status)
  )
    throw Error("pending");
  const hash = tx.hash.toLowerCase(),
    block = Number(tx.block_number);
  const belongs = (r) =>
    r.transaction_hash?.toLowerCase() === hash &&
    Number(r.block_number) === block;
  if (
    !logs.every(belongs) ||
    !tokenRows.every(belongs) ||
    !(traces || []).every(belongs)
  )
    throw Error("inconsistent");
  const tokens = {};
  for (const item of tokenRows) {
    const token = item.token,
      address = lower(token?.address_hash);
    if (address && token.type === "ERC-20")
      tokens[address] = {
        symbol: String(token.symbol || "").slice(0, 30),
        decimals: intString(token.decimals),
      };
  }
  // CALL/CREATE may transfer ETH. DELEGATECALL inherits value but does not move it.
  const native = (traces || [])
    .filter(
      (x) =>
        x.success === true &&
        !x.error &&
        ["call", "create", "create2", "selfdestruct", "suicide"].includes(
          x.type,
        ) &&
        BigInt(intString(x.value) || 0) > 0n &&
        !(
          Number(x.index) === 0 &&
          addr(x.from) === addr(tx.from) &&
          addr(x.to) === addr(tx.to) &&
          String(x.value) === String(tx.value)
        ),
    )
    .map((x) => ({
      from: addr(x.from),
      to: addr(x.to) || addr(x.created_contract),
      amount: String(x.value),
    }));
  return {
    chain: Number(chain),
    hash,
    block,
    ...(validHash(tx.block_hash)
      ? { blockHash: tx.block_hash.toLowerCase() }
      : {}),
    time: tx.timestamp,
    ok: tx.status === "ok",
    from: addr(tx.from),
    to: addr(tx.to) || addr(tx.created_contract),
    value: intString(tx.value) || "0",
    fee: tx.fee?.type === "actual" ? intString(tx.fee.value) : null,
    method: String(tx.method || "").slice(0, 80),
    nativeComplete: traces !== null && !tx.has_error_in_internal_transactions,
    native,
    tokens,
    logs: logs
      .map((l) => ({
        index: Number(l.index),
        address: addr(l.address),
        topics: l.topics.filter(Boolean),
        data: l.data,
      }))
      .sort((a, b) => a.index - b.index),
  };
}
async function json(url, signal) {
  let response;
  const timeout = AbortSignal.timeout(11000);
  try {
    response = await fetch(url, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { Accept: "application/json" },
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  } catch (e) {
    throw Object.assign(Error("network"), { cause: e });
  }
  if (!response.ok)
    throw Error(
      response.status === 404
        ? "missing"
        : response.status === 429
          ? "busy"
          : "network",
    );
  return response.json();
}
async function pages(base, endpoint, signal, maxPages = 4) {
  let next = null;
  const rows = [];
  for (let i = 0; i < maxPages; i++) {
    const url = new URL(base + endpoint);
    if (next) url.search = new URLSearchParams(next);
    const data = await json(url, signal);
    if (!Array.isArray(data.items)) throw Error("network");
    rows.push(...data.items);
    next = data.next_page_params;
    if (!next) return rows;
  }
  throw Error("large");
}
export async function loadTransaction(chain, input, signal) {
  const hash = String(input).trim().toLowerCase();
  if (!validHash(hash) || !networks[chain]) throw Error("hash");
  signal?.throwIfAborted();
  const stop = new AbortController();
  const lookup = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  // Give the indexed receipt a head start. An error or slow response starts an
  // independent read without discarding an explorer response still in flight.
  let startNode;
  const nodeReady = new Promise((resolve) => {
    startNode = resolve;
  });
  const timer = setTimeout(startNode, 1600);
  let partial;
  async function complete(work) {
    try {
      const record = await work;
      lookup.throwIfAborted();
      if (record.nativeComplete || !record.ok) return record;
      partial ??= record;
      throw Error("partial");
    } catch (error) {
      startNode();
      if (["inconsistent", "large"].includes(error.message)) stop.abort(error);
      throw error;
    }
  }
  try {
    return await Promise.any([
      complete(loadIndexedTransaction(chain, hash, lookup)),
      complete(
        nodeReady.then(() => {
          lookup.throwIfAborted();
          return loadNodeTransaction(chain, hash, lookup);
        }),
      ),
    ]);
  } catch (error) {
    lookup.throwIfAborted();
    if (partial) return partial;
    if (error.errors.every((e) => e.message === "missing"))
      throw Error("missing");
    throw (
      error.errors.find((e) => ["pending", "busy"].includes(e.message)) ??
      Error("network")
    );
  } finally {
    clearTimeout(timer);
    stop.abort();
    startNode();
  }
}
async function loadIndexedTransaction(chain, hash, signal) {
  const base = networks[chain].api;
  const url = "/transactions/" + hash;
  const tx = await json(base + url, signal);
  if (tx.hash?.toLowerCase() !== hash) throw Error("inconsistent");
  if (!tx.block_number || !["ok", "error"].includes(tx.status))
    throw Error("pending");
  const [logs, firstTransferPage, traces] = await Promise.all([
    receiptLogs(chain, tx, base, url, signal),
    json(base + url + "/token-transfers", signal).catch(() => ({ items: [] })),
    nativeTraces(chain, tx, base, signal),
  ]);
  const tokens = Array.isArray(firstTransferPage.items)
    ? firstTransferPage.items
    : [];
  const known = new Set(tokens.map((t) => lower(t.token?.address_hash)));
  const missing = [
    ...new Set(
      logs
        .filter(
          (l) =>
            l.topics[0] === topic.transfer &&
            l.topics.filter(Boolean).length === 3,
        )
        .map((l) => addr(l.address)),
    ),
  ]
    .filter((a) => a && !known.has(a))
    .slice(0, 4);
  const metadata = await Promise.allSettled(
    missing.map((a) => json(base + "/tokens/" + a, signal)),
  );
  for (let i = 0; i < metadata.length; i++)
    if (
      metadata[i].status === "fulfilled" &&
      lower(metadata[i].value?.address_hash) === missing[i]
    )
      tokens.push({
        transaction_hash: hash,
        block_number: tx.block_number,
        token: metadata[i].value,
      });
  return compact(chain, tx, logs, tokens, traces);
}
// A bulk transfer can span many explorer pages. The RPC receipt contains its complete log set.
export function rpcLogs(receipt, tx) {
  if (
    receipt?.transactionHash?.toLowerCase() !== tx.hash.toLowerCase() ||
    Number(receipt.blockNumber) !== Number(tx.block_number) ||
    (tx.block_hash &&
      receipt.blockHash?.toLowerCase() !== tx.block_hash.toLowerCase()) ||
    Number(receipt.status) !== (tx.status === "ok" ? 1 : 0) ||
    !Array.isArray(receipt.logs)
  )
    throw Error("inconsistent");
  if (receipt.logs.length > 5000) throw Error("large");
  return receipt.logs.map((l) => {
    if (
      l.removed ||
      l.transactionHash?.toLowerCase() !== tx.hash.toLowerCase() ||
      l.blockHash !== receipt.blockHash ||
      Number(l.blockNumber) !== Number(tx.block_number) ||
      !lower(l.address) ||
      !Array.isArray(l.topics) ||
      typeof l.data !== "string"
    )
      throw Error("inconsistent");
    return {
      transaction_hash: l.transactionHash,
      block_number: Number(l.blockNumber),
      index: Number(l.logIndex),
      address: l.address,
      topics: l.topics,
      data: l.data,
    };
  });
}
export async function nodeRpc(node, method, params, signal, nullable = false) {
  const limit = AbortSignal.timeout(6500);
  const res = await fetch(node, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: signal ? AbortSignal.any([signal, limit]) : limit,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw Error("network");
  const data = await res.json();
  if (data.error || !("result" in data) || (data.result == null && !nullable))
    throw Error("network");
  return data.result;
}

const quantityHex = (value) =>
  typeof value === "string" && /^0x[0-9a-f]+$/i.test(value);
function nodeFee(tx, receipt) {
  const price =
    receipt.effectiveGasPrice ??
    (Number(tx.type ?? 0) < 2 ? tx.gasPrice : null);
  if (!quantityHex(receipt.gasUsed) || !quantityHex(price)) return null;
  let fee = BigInt(receipt.gasUsed) * BigInt(price);
  if (Number(tx.type) === 3) {
    if (!quantityHex(receipt.blobGasUsed) || !quantityHex(receipt.blobGasPrice))
      return null;
    fee += BigInt(receipt.blobGasUsed) * BigInt(receipt.blobGasPrice);
  }
  return { type: "actual", value: fee.toString() };
}
const tokenProfile = new Interface([
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
]);
async function nodeTokenRows(node, chain, tx, logs, signal) {
  const contracts = [
    ...new Set(
      logs
        .filter((l) => l.topics[0] === topic.transfer && l.topics.length === 3)
        .map((l) => lower(l.address)),
    ),
  ]
    .filter((a) => !knownAsset(chain, a))
    .slice(0, 12);
  return Promise.all(
    contracts.map(async (address) => {
      async function read(field) {
        const call = {
          to: address,
          data: tokenProfile.encodeFunctionData(field),
        };
        const value = await nodeRpc(
          node,
          "eth_call",
          [call, tx.blockNumber],
          signal,
        );
        if (field === "symbol" && validHash(value))
          return decodeBytes32String(value);
        return String(tokenProfile.decodeFunctionResult(field, value)[0]);
      }
      const [decimals, symbol] = await Promise.all([
        read("decimals").catch(() => null),
        read("symbol").catch(() => ""),
      ]);
      return {
        transaction_hash: tx.hash,
        block_number: Number(tx.blockNumber),
        token: { type: "ERC-20", address_hash: address, decimals, symbol },
      };
    }),
  );
}
async function loadNodeTransaction(chain, hash, signal) {
  const errors = [];
  for (const node of [...networks[chain].rpc].reverse()) {
    try {
      const [id, tx, receipt] = await Promise.all([
        nodeRpc(node, "eth_chainId", [], signal),
        nodeRpc(node, "eth_getTransactionByHash", [hash], signal, true),
        nodeRpc(node, "eth_getTransactionReceipt", [hash], signal, true),
      ]);
      if (Number(id) !== Number(chain)) throw Error("network");
      if (!tx) throw Error(receipt ? "network" : "missing");
      if (tx.hash?.toLowerCase() !== hash) throw Error("inconsistent");
      if (tx.blockNumber == null) throw Error("pending");
      if (!receipt || !["0x0", "0x1"].includes(receipt.status))
        throw Error("network");
      if (
        !validHash(tx.blockHash) ||
        !quantityHex(tx.blockNumber) ||
        !quantityHex(tx.transactionIndex) ||
        !lower(tx.from) ||
        (tx.to !== null && !lower(tx.to)) ||
        !quantityHex(tx.value) ||
        lower(tx.from) !== lower(receipt.from) ||
        lower(tx.to) !== lower(receipt.to) ||
        tx.transactionIndex !== receipt.transactionIndex
      )
        throw Error("inconsistent");
      const summary = {
        hash,
        block_number: Number(tx.blockNumber),
        block_hash: tx.blockHash,
        status: receipt.status === "0x1" ? "ok" : "error",
        from: tx.from,
        to: tx.to,
        created_contract: receipt.contractAddress,
        value: BigInt(tx.value).toString(),
        fee: nodeFee(tx, receipt),
        method: tx.input?.slice(0, 10),
      };
      const logs = rpcLogs(receipt, summary);
      const header = await nodeRpc(
        node,
        "eth_getBlockByNumber",
        [tx.blockNumber, false],
        signal,
      );
      if (
        header.hash !== tx.blockHash ||
        header.number !== tx.blockNumber ||
        !quantityHex(header.timestamp) ||
        header.transactions?.[Number(tx.transactionIndex)]?.toLowerCase() !==
          hash
      )
        throw Error("inconsistent");
      summary.timestamp = new Date(
        Number(header.timestamp) * 1000,
      ).toISOString();
      const [tokens, traces] = await Promise.all([
        nodeTokenRows(node, Number(chain), tx, logs, signal),
        summary.status === "ok" ? nodeTraces(chain, summary, signal) : [],
      ]);
      signal.throwIfAborted();
      return compact(chain, summary, logs, tokens, traces);
    } catch (error) {
      signal.throwIfAborted();
      if (["inconsistent", "large"].includes(error.message)) throw error;
      errors.push(error.message);
    }
  }
  if (errors.includes("pending")) throw Error("pending");
  throw Error(errors.every((e) => e === "missing") ? "missing" : "network");
}
async function receiptLogs(chain, tx, base, url, signal) {
  for (const node of networks[chain].rpc) {
    try {
      return rpcLogs(
        await nodeRpc(node, "eth_getTransactionReceipt", [tx.hash], signal),
        tx,
      );
    } catch (e) {
      if (signal?.aborted || ["inconsistent", "large"].includes(e.message))
        throw e;
    }
  }
  return pages(base, url + "/logs", signal, 12);
}

// Read only transfers emitted by the registered USDC contract in this exact receipt.
export async function liveUsdcChange(raw, wallet, signal) {
  const network = networks[raw.chain],
    owner = lower(wallet);
  if (!network || !owner) throw Error("address");
  for (const node of network.rpc) {
    try {
      const receipt = await nodeRpc(
        node,
        "eth_getTransactionReceipt",
        [raw.hash],
        signal,
      );
      if (raw.blockHash && raw.blockHash !== receipt.blockHash)
        throw Error("inconsistent");
      const logs = rpcLogs(receipt, {
        hash: raw.hash,
        block_number: raw.block,
        status: raw.ok ? "ok" : "error",
      });
      let net = 0n;
      for (const log of logs) {
        if (
          lower(log.address) !== network.usdc ||
          log.topics[0] !== topic.transfer ||
          log.topics.length !== 3
        )
          continue;
        if (
          ![log.topics[1], log.topics[2], log.data].every((x) =>
            /^0x[0-9a-f]{64}$/i.test(x),
          )
        )
          throw Error("inconsistent");
        if (lower("0x" + log.topics[1].slice(-40)) === owner)
          net -= BigInt(log.data);
        if (lower("0x" + log.topics[2].slice(-40)) === owner)
          net += BigInt(log.data);
      }
      return net;
    } catch (error) {
      if (signal?.aborted || error.message === "inconsistent") throw error;
    }
  }
  throw Error("network");
}
const poolFactories = new Interface([
  "function getPair(address,address) view returns (address)",
  "function getPool(address,address,uint24) view returns (address)",
]);

// Query the factory at the swap's actual block. The receipt also has to contain
// the Swap event from the returned address, on that same canonical block.
export async function verifyPoolAtTrade(raw, pool, signal, read = nodeRpc) {
  const network = networks[raw.chain];
  if (!network || ![2, 3].includes(pool.version) || !validHash(raw.hash))
    throw Error("inconsistent");
  const v3 = pool.version === 3;
  const method = v3 ? "getPool" : "getPair";
  const factory = v3 ? network.v3 : network.v2;
  const args = v3 ? [...pool.tokens, pool.fee] : pool.tokens;
  const call = {
    to: factory,
    data: poolFactories.encodeFunctionData(method, args),
  };
  const blockTag = "0x" + raw.block.toString(16);
  for (const node of network.rpc) {
    try {
      const [chainId, receipt] = await Promise.all([
        read(node, "eth_chainId", [], signal),
        read(node, "eth_getTransactionReceipt", [raw.hash], signal),
      ]);
      if (
        Number(BigInt(chainId)) !== raw.chain ||
        !validHash(receipt?.blockHash)
      )
        throw Error("inconsistent");
      const logs = rpcLogs(receipt, {
        hash: raw.hash,
        block_number: raw.block,
        block_hash: raw.blockHash,
        status: "ok",
      });
      if (
        !logs.some(
          (log) =>
            lower(log.address) === pool.pool &&
            log.topics[0] === (v3 ? topic.v3 : topic.v2),
        )
      )
        throw Error("inconsistent");
      const [result, header] = await Promise.all([
        read(node, "eth_call", [call, blockTag], signal),
        read(node, "eth_getBlockByNumber", [blockTag, false], signal),
      ]);
      const [found] = poolFactories.decodeFunctionResult(method, result);
      if (
        header?.hash !== receipt.blockHash ||
        Number(header.number) !== raw.block ||
        lower(found) !== pool.pool
      )
        throw Error("inconsistent");
      return {
        pool: lower(found),
        factory,
        block: raw.block,
        blockHash: receipt.blockHash,
        method,
      };
    } catch (error) {
      if (signal?.aborted || error.message === "inconsistent") throw error;
    }
  }
  throw Error("network");
}
export function legacyTraces(data) {
  if (
    !Array.isArray(data?.result) ||
    data.result.length >= 1000 ||
    (data.status !== "1" && !/no .*transactions/i.test(data.message || ""))
  )
    throw Error("traces");
  return data.result.map((x) => ({
    transaction_hash: x.transactionHash,
    block_number: x.blockNumber,
    index: x.index,
    success: x.isError === "0",
    error: x.errCode,
    from: x.from,
    to: x.to,
    created_contract: x.contractAddress,
    type: x.callType || x.type,
    value: x.value,
  }));
}
// The trace tree binds ETH movements to a transaction and its block. A reverted
// call also reverts every transfer made by its children.
export function rpcTraces(frames, tx) {
  if (!Array.isArray(frames) || !frames.length || frames.length > 5000)
    throw Error("traces");
  const byPath = new Map(),
    result = [];
  const blockHash = tx.block_hash || frames[0].blockHash;
  if (!validHash(blockHash)) throw Error("traces");
  for (const frame of frames) {
    const path = frame.traceAddress;
    if (
      frame.transactionHash?.toLowerCase() !== tx.hash.toLowerCase() ||
      frame.blockHash !== blockHash ||
      Number(frame.blockNumber) !== Number(tx.block_number) ||
      !Array.isArray(path) ||
      !path.every((i) => Number.isSafeInteger(i) && i >= 0) ||
      !Number.isSafeInteger(frame.subtraces) ||
      frame.subtraces < 0 ||
      frame.subtraces >= frames.length ||
      byPath.has(path.join("/"))
    )
      throw Error("traces");
    byPath.set(path.join("/"), frame);
  }
  const root = byPath.get("");
  if (!root || Boolean(root.error) !== (tx.status === "error"))
    throw Error("traces");
  const pending = [{ frame: root, reverted: false }];
  let visited = 0;
  while (pending.length) {
    const { frame, reverted } = pending.pop();
    const failed = reverted || Boolean(frame.error);
    visited++;
    for (let i = 0; i < frame.subtraces; i++) {
      const child = byPath.get([...frame.traceAddress, i].join("/"));
      if (!child) throw Error("traces");
      pending.push({ frame: child, reverted: failed });
    }
    if (frame === root || failed) continue;
    const action = frame.action;
    const type = frame.type === "call" ? action.callType : frame.type;
    if (["delegatecall", "staticcall", "callcode"].includes(type)) continue;
    if (!["call", "create", "suicide"].includes(type)) throw Error("traces");
    const value = BigInt(type === "suicide" ? action.balance : action.value);
    if (value === 0n) continue;
    const from = lower(type === "suicide" ? action.address : action.from);
    const to = lower(
      type === "suicide"
        ? action.refundAddress
        : type === "create"
          ? frame.result?.address
          : action.to,
    );
    if (!from || !to || value < 0n) throw Error("traces");
    result.push({
      transaction_hash: tx.hash,
      block_number: tx.block_number,
      index: visited,
      success: true,
      type,
      from,
      to,
      value: value.toString(),
    });
  }
  if (visited !== frames.length) throw Error("traces");
  return result;
}
async function nativeTraces(chain, tx, base, signal) {
  const hash = tx.hash;
  try {
    return legacyTraces(
      await json(
        base.replace(/\/v2$/, "") +
          "?module=account&action=txlistinternal&txhash=" +
          hash,
        signal,
      ),
    );
  } catch (e) {
    if (signal?.aborted) throw e;
  }
  const traces = await nodeTraces(chain, tx, signal);
  if (traces !== null) return traces;
  return pages(
    base,
    "/transactions/" + hash + "/internal-transactions",
    signal,
  ).catch(() => null);
}
async function nodeTraces(chain, tx, signal) {
  for (const node of [...networks[chain].rpc].reverse()) {
    try {
      return rpcTraces(
        await nodeRpc(node, "trace_transaction", [tx.hash], signal),
        tx,
      );
    } catch (e) {
      if (signal?.aborted) throw e;
    }
  }
  return null;
}
export async function recentHashes(chain, wallet, signal, options = {}) {
  const address = getAddress(wallet),
    base = networks[chain].api + "/addresses/" + address;
  return nextHistoryPage(
    (source, cursor) => {
      const url = new URL(base + "/" + source);
      if (cursor) url.search = new URLSearchParams(cursor);
      return json(url, signal);
    },
    { ...options, signal },
  );
}
export { ensIdentity, issuerEndpoint } from "./ens.mjs";
