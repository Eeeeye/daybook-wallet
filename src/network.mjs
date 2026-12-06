import { getAddress } from "ethers";
import { lower, networks, validHash, topic } from "./ledger.mjs";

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
  const hash = String(input).trim().toLowerCase(),
    base = networks[chain]?.api;
  if (!validHash(hash) || !base) throw Error("hash");
  const url = "/transactions/" + hash;
  const tx = await json(base + url, signal);
  if (tx.hash?.toLowerCase() !== hash) throw Error("inconsistent");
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
async function transactionRpc(node, method, hash, signal) {
  const limit = AbortSignal.timeout(6500);
  const res = await fetch(node, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: signal ? AbortSignal.any([signal, limit]) : limit,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [hash] }),
  });
  if (!res.ok) throw Error("network");
  const data = await res.json();
  if (data.error || data.result == null) throw Error("network");
  return data.result;
}
async function receiptLogs(chain, tx, base, url, signal) {
  for (const node of networks[chain].rpc) {
    try {
      return rpcLogs(
        await transactionRpc(
          node,
          "eth_getTransactionReceipt",
          tx.hash,
          signal,
        ),
        tx,
      );
    } catch (e) {
      if (signal?.aborted || ["inconsistent", "large"].includes(e.message))
        throw e;
    }
  }
  return pages(base, url + "/logs", signal, 12);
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
  // The two explorer endpoints can time out together. Try an independent node.
  for (const node of [...networks[chain].rpc].reverse()) {
    try {
      return rpcTraces(
        await transactionRpc(node, "trace_transaction", hash, signal),
        tx,
      );
    } catch (e) {
      if (signal?.aborted) throw e;
    }
  }
  return pages(
    base,
    "/transactions/" + hash + "/internal-transactions",
    signal,
  ).catch(() => null);
}
export async function recentHashes(chain, wallet, signal) {
  const address = getAddress(wallet),
    base = networks[chain].api + "/addresses/" + address;
  // The two indexes cover direct transactions and transfers sent by contracts.
  const answers = await Promise.allSettled([
    json(base + "/transactions", signal),
    json(base + "/token-transfers", signal),
  ]);
  const rows = answers.filter(
    (r) => r.status === "fulfilled" && Array.isArray(r.value.items),
  );
  if (!rows.length) throw Error("network");
  const byHash = new Map();
  for (const page of rows)
    for (const x of page.value.items) {
      const h = x.transaction_hash || x.hash;
      if (validHash(h) && x.block_number)
        byHash.set(h.toLowerCase(), {
          hash: h.toLowerCase(),
          time: Date.parse(x.timestamp) || 0,
          block: Number(x.block_number),
        });
    }
  return {
    hashes: [...byHash.values()]
      .sort((a, b) => b.block - a.block || b.time - a.time)
      .slice(0, 6)
      .map((x) => x.hash),
    partial: rows.length < 2,
  };
}
export { ensIdentity, issuerEndpoint } from "./ens.mjs";
