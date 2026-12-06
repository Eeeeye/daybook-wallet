import { Interface } from "ethers";
import { addressInput, decodeRecord, describe, lower, networks, topic, validHash } from "./ledger.mjs";
import { loadTransaction, nodeRpc, verifyPoolAtTrade } from "./network.mjs";

const mainnet = networks[1];
const token = new Interface(["function balanceOf(address) view returns (uint256)"]);
const tag = (block) => "0x" + block.toString(16);
const word = /^0x[0-9a-f]{64}$/i;

// A balance at block N includes every transaction in N. Attribute each Transfer
// to its own hash before comparing this receipt with the two balanceOf calls.
export function reconcileBlockLogs(raw, wallet, outgoing, incoming) {
  const owner = "0x" + wallet.slice(2).toLowerCase().padStart(64, "0");
  const seen = new Map(), byTransaction = new Map();
  for (const [index, logs] of [outgoing, incoming].entries()) {
    if (!Array.isArray(logs)) throw Error("network");
    for (const log of logs) {
      const topics = log.topics || [];
      if (log.removed || lower(log.address) !== mainnet.usdc ||
          log.blockHash?.toLowerCase() !== raw.blockHash || Number(log.blockNumber) !== raw.block ||
          !validHash(log.transactionHash) || !/^0x[\da-f]+$/i.test(log.logIndex) ||
          topics.length !== 3 || topics[0] !== topic.transfer ||
          !topics.slice(1).every(t => /^0x0{24}[\da-f]{40}$/i.test(t)) ||
          topics[index + 1].toLowerCase() !== owner || !word.test(log.data))
        throw Error("inconsistent");
      const hash = log.transactionHash.toLowerCase(), key = Number(log.logIndex);
      const fingerprint = [hash, ...topics, log.data].join("/").toLowerCase();
      if (seen.has(key)) {
        if (seen.get(key) !== fingerprint) throw Error("inconsistent");
        continue;
      }
      seen.set(key, fingerprint);
      const amount = BigInt(log.data);
      const change = (topics[2].toLowerCase() === owner ? amount : 0n) -
        (topics[1].toLowerCase() === owner ? amount : 0n);
      byTransaction.set(hash, (byTransaction.get(hash) || 0n) + change);
    }
  }
  const selected = byTransaction.get(raw.hash) || 0n;
  byTransaction.delete(raw.hash);
  return { selected, others: [...byTransaction].map(([hash, net]) => ({ hash, units: String(net) })) };
}

export async function readBlockBalances(raw, wallet, receiptUnits, signal, read = nodeRpc) {
  const at = tag(raw.block), previous = tag(raw.block - 1);
  const accountTopic = "0x" + wallet.slice(2).toLowerCase().padStart(64, "0");
  const call = { to: mainnet.usdc, data: token.encodeFunctionData("balanceOf", [wallet]) };
  // dRPC serves historical balances; the other configured mainnet reader can
  // independently handle a recent block or take over when coverage changes.
  for (const node of [...mainnet.rpc].reverse()) {
    try {
      const rpc = (method, params) => read(node, method, params, signal);
      const header = () => rpc("eth_getBlockByNumber", [at, false]);
      const [chain, block] = await Promise.all([rpc("eth_chainId", []), header()]);
      if (Number(chain) !== 1 || Number(block?.number) !== raw.block ||
          !validHash(block.hash) || !validHash(block.parentHash) ||
          (raw.blockHash && block.hash !== raw.blockHash) || !block.transactions?.includes(raw.hash))
        throw Error("inconsistent");
      const [before, after] = await Promise.all([
        rpc("eth_call", [call, previous]), rpc("eth_call", [call, at]),
      ]);
      if (!word.test(before) || !word.test(after)) throw Error("network");
      const getLogs = (topics) => rpc("eth_getLogs", [{
        address: mainnet.usdc, fromBlock: at, toBlock: at, topics,
      }]);
      const [outgoing, incoming, again] = await Promise.all([
        getLogs([topic.transfer, accountTopic]), getLogs([topic.transfer, null, accountTopic]), header(),
      ]);
      if (again?.hash !== block.hash || again.parentHash !== block.parentHash) throw Error("inconsistent");
      const { selected, others } = reconcileBlockLogs({ ...raw, blockHash: block.hash }, wallet, outgoing, incoming);
      const opening = BigInt(before), closing = BigInt(after);
      const other = others.reduce((sum, x) => sum + BigInt(x.units), 0n);
      const residual = closing - opening - selected - other;
      return {
        status: selected === receiptUnits && residual === 0n ? "balanced" : "conflict",
        openingBlock: raw.block - 1, openingHash: block.parentHash, closingBlock: raw.block, closingHash: block.hash,
        opening: String(opening), closing: String(closing), selected: String(selected),
        other: String(other), others, residual: String(residual),
      };
    } catch (error) {
      signal?.throwIfAborted();
      if (error.message === "inconsistent") return { status: "conflict" };
    }
  }
  return { status: "unavailable" };
}

/**
 * Read-only action advertised by the ENS service card. Inputs are public
 * Ethereum mainnet identifiers. Amounts in the result are integer strings.
 */
export async function reconcileUSDC({ wallet, transaction }, {
  signal, onProgress = () => {}, load = loadTransaction, balances = readBlockBalances, poolProof = verifyPoolAtTrade,
} = {}) {
  const owner = addressInput(String(wallet ?? "").trim());
  const hash = String(transaction ?? "").trim().toLowerCase();
  if (!owner) throw Error("address");
  if (!validHash(hash)) throw Error("hash");
  onProgress("transaction");
  const raw = await load(1, hash, signal);
  if (raw.chain !== 1 || raw.hash !== hash || !Number.isSafeInteger(raw.block) || raw.block < 1)
    throw Error("inconsistent");
  const entry = describe(raw, owner);
  if (!entry.relevant) throw Error("unrelated");
  const net = entry.changes.find(x => x.id === mainnet.usdc)?.amount ?? 0n;
  onProgress("balances");
  const state = await balances(raw, owner, net, signal);
  const pools = [];
  let protocolStatus = "unused";
  if (entry.kind === "swap" && net !== 0n) {
    onProgress("uniswap");
    try {
      for (const pool of entry.pools) {
        const proof = await poolProof(raw, pool, signal);
        if (state.closingHash && proof.blockHash !== state.closingHash) throw Error("inconsistent");
        pools.push({ version: pool.version, ...proof });
      }
      protocolStatus = "verified";
    } catch (error) {
      signal?.throwIfAborted();
      protocolStatus = error.message === "inconsistent" ? "conflict" : "unavailable";
    }
  }
  // A receipt can contain a real swap and a separate USDC payment. Only
  // attribute the whole change to the exchange when every wallet USDC leg
  // goes directly to or from a factory-verified pool.
  const provenPools = new Set(pools.map(pool => pool.pool));
  const walletMoves = protocolStatus === "verified" ? decodeRecord(raw).moves.filter(move =>
    move.amount > 0n && move.from !== move.to && (move.from === owner || move.to === owner)) : [];
  const usdcMoves = walletMoves.filter(move => move.asset === mainnet.usdc);
  const swap = usdcMoves.length > 0 &&
    usdcMoves.every(move => provenPools.has(move.from === owner ? move.to : move.from));
  // Only show the other side of a trade when the wallet exchanged that token
  // directly with a verified pool. An unrelated deposit can share the receipt.
  const pairTokens = new Map(entry.pools.filter(p => provenPools.has(p.pool)).map(p => [p.pool, p.tokens]));
  const counterUnits = new Map();
  if (swap) for (const move of walletMoves) {
    const peer = move.from === owner ? move.to : move.from;
    if (move.asset === mainnet.usdc || !pairTokens.get(peer)?.includes(move.asset)) continue;
    const signed = move.to === owner ? move.amount : -move.amount;
    counterUnits.set(move.asset, (counterUnits.get(move.asset) || 0n) + signed);
  }
  const counterAssets = entry.changes.filter(x => net * (counterUnits.get(x.id) ?? 0n) < 0n)
    .map(x => ({ asset: x.id, symbol: x.symbol, decimals: x.decimals, units: String(counterUnits.get(x.id)) }));
  const classified = swap || ["received", "sent", "failed", "approval", "wrap"].includes(entry.kind) ||
    (net === 0n && entry.kind !== "partial");
  const status = state.status === "conflict" || protocolStatus === "conflict" ? "conflict" :
    state.status === "balanced" && classified ? "verified" : "partial";
  return {
    protocol: "daybook.usdc-balance/1", status, wallet: owner, transaction: hash, chainId: 1,
    token: mainnet.usdc, decimals: 6, block: raw.block, blockHash: state.closingHash || raw.blockHash || null,
    balance: state, transactionUnits: String(net), kind: entry.kind, uniswap: { status: protocolStatus, fullUsdcAttribution: swap, counterAssets, pools },
    changes: entry.changes.map(x => ({ asset: x.id, symbol: x.symbol, decimals: x.decimals, units: String(x.amount) })),
    externalUsdcPaid: status === "conflict" ? null : swap || ["received", "failed", "approval", "wrap"].includes(entry.kind) ? "0" :
      entry.kind === "sent" ? String(net < 0n ? -net : 0n) : null,
    ownGasWei: raw.from === owner ? raw.fee : "0",
  };
}
