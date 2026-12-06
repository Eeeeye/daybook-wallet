import {
  AbiCoder,
  Interface,
  ZeroAddress,
  getAddress,
  getCreate2Address,
  id,
  keccak256,
  solidityPacked,
  formatUnits,
} from "ethers";

export const networks = {
  1: {
    name: "Ethereum",
    api: "https://eth.blockscout.com/api/v2",
    explorer: "https://etherscan.io",
    rpc: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org"],
    weth: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2",
    usdc: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    v2: "0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f",
    v3: "0x1f98431c8ad98523631ae4a59f267346ea31f984",
  },
  11155111: {
    name: "Sepolia",
    api: "https://eth-sepolia.blockscout.com/api/v2",
    explorer: "https://sepolia.etherscan.io",
    rpc: [
      "https://ethereum-sepolia-rpc.publicnode.com",
      "https://sepolia.drpc.org",
    ],
    weth: "0xfff9976782d46cc05630d1f6ebab18b2324d6b14",
    usdc: "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238",
    v2: "0xf62c03e08ada871a0beb309762e260a7a6a880e6",
    v3: "0x0227628f3f023bb0b980b67d528571c95c6dac1c",
  },
};
export const event = new Interface([
  "event Transfer(address indexed from,address indexed to,uint256 value)",
  "event Approval(address indexed owner,address indexed spender,uint256 value)",
  "event Deposit(address indexed dst,uint256 wad)",
  "event Withdrawal(address indexed src,uint256 wad)",
  "event Swap(address indexed sender,uint256 amount0In,uint256 amount1In,uint256 amount0Out,uint256 amount1Out,address indexed to)",
  "event Swap(address indexed sender,address indexed recipient,int256 amount0,int256 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick)",
]);
export const topic = {
  transfer: id("Transfer(address,address,uint256)"),
  approval: id("Approval(address,address,uint256)"),
  deposit: id("Deposit(address,uint256)"),
  withdrawal: id("Withdrawal(address,uint256)"),
  v2: id("Swap(address,uint256,uint256,uint256,uint256,address)"),
  v3: id("Swap(address,address,int256,int256,uint160,uint128,int24)"),
};
const init2 =
  "0x96e8ac4277198ff8b6f785478aa9a39f403cb768dd02cbee326c3e7da348845f";
const init3 =
  "0xe34f199b19b2b4f47f68442619d555527d244f78a3297ea89325f843f87b8b54";
export const lower = (v) =>
  typeof v === "string" && /^0x[0-9a-f]{40}$/i.test(v) ? v.toLowerCase() : "";
export const validHash = (v) => /^0x[0-9a-f]{64}$/i.test(v);
export const short = (v) => (v ? v.slice(0, 6) + "…" + v.slice(-4) : "—");
export const eth = { id: "eth", symbol: "ETH", decimals: 18 };
const zero = ZeroAddress.toLowerCase();
const word = /^0x[0-9a-f]{64}$/i;
export function candidatePool(chain, a, b, fee) {
  const [first, second] = [lower(a), lower(b)].sort();
  if (!first || first === second || !networks[chain]) return "";
  const v2 = fee == null;
  const salt = v2
    ? keccak256(solidityPacked(["address", "address"], [first, second]))
    : keccak256(
        AbiCoder.defaultAbiCoder().encode(
          ["address", "address", "uint24"],
          [first, second, fee],
        ),
      );
  return getCreate2Address(
    networks[chain][v2 ? "v2" : "v3"],
    salt,
    v2 ? init2 : init3,
  ).toLowerCase();
}
export function decodeRecord(raw) {
  const moves = [],
    swaps = [],
    approvals = [],
    wraps = [];
  for (const log of raw.logs) {
    const [sig] = log.topics;
    try {
      if (
        [topic.transfer, topic.approval].includes(sig) &&
        (log.topics.length !== 3 || !word.test(log.data))
      )
        continue;
      if (!Object.values(topic).includes(sig)) continue;
      const args = event.parseLog(log).args;
      if (sig === topic.transfer)
        moves.push({
          asset: log.address,
          from: lower(args[0]),
          to: lower(args[1]),
          amount: args[2],
        });
      if (sig === topic.approval)
        approvals.push({
          asset: log.address,
          owner: lower(args[0]),
          spender: lower(args[1]),
          amount: args[2],
        });
      if (sig === topic.v2 || sig === topic.v3)
        swaps.push({ pool: log.address, version: sig === topic.v2 ? 2 : 3 });
      if (
        (sig === topic.deposit || sig === topic.withdrawal) &&
        log.address === networks[raw.chain].weth
      )
        wraps.push({
          asset: log.address,
          from: sig === topic.deposit ? zero : lower(args[0]),
          to: sig === topic.deposit ? lower(args[0]) : zero,
          amount: args[1],
        });
    } catch {
      /* Unsupported event shape contributes no wallet movement. */
    }
  }
  for (const wrap of wraps)
    if (
      !moves.some(
        (m) =>
          m.asset === wrap.asset &&
          m.from === wrap.from &&
          m.to === wrap.to &&
          m.amount === wrap.amount,
      )
    )
      moves.push(wrap);
  const pools = [];
  for (const swap of swaps) {
    const tokens = [
      ...new Set(
        moves
          .filter((m) => m.from === swap.pool || m.to === swap.pool)
          .map((m) => m.asset),
      ),
    ];
    if (tokens.length > 10) continue;
    let found;
    for (let i = 0; i < tokens.length && !found; i++)
      for (const b of tokens.slice(i + 1)) {
        const fees =
          swap.version === 2 ? [null] : [100, 500, 3000, 10000, 200, 300, 400];
        const fee = fees.find(
          (f) => candidatePool(raw.chain, tokens[i], b, f) === swap.pool,
        );
        if (fee !== undefined) {
          found = { ...swap, tokens: [tokens[i], b], fee };
          break;
        }
      }
    if (found && !pools.some((p) => p.pool === found.pool)) pools.push(found);
  }
  return { moves, pools, approvals, wraps };
}
export function knownAsset(chain, token) {
  if (token === "eth") return eth;
  const net = networks[chain];
  if (token === net.usdc) return { id: token, symbol: "USDC", decimals: 6 };
  if (token === net.weth) return { id: token, symbol: "WETH", decimals: 18 };
  if (chain === 1 && token === "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599")
    return { id: token, symbol: "WBTC", decimals: 8 };
  if (chain === 1 && token === "0xdac17f958d2ee523a2206206994597c13d831ec7")
    return { id: token, symbol: "USDT", decimals: 6 };
  return null;
}
export function asset(raw, token) {
  const known = knownAsset(raw.chain, token);
  if (known) return known;
  const meta = raw.tokens?.[token];
  const symbol = String(meta?.symbol || "")
    .replace(/[^\p{L}\p{N}._-]/gu, "")
    .slice(0, 14);
  const decimals = Number(meta?.decimals);
  if (
    !meta ||
    meta.decimals == null ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 36
  )
    return { id: token, symbol: short(token) + " units", decimals: 0 };
  return {
    id: token,
    symbol: (symbol || "Token") + " · " + short(token),
    decimals,
  };
}
function connectedToPool(change, raw, decoded, owner) {
  const buying = change.amount > 0n,
    wrap = networks[raw.chain].weth,
    token = change.id === "eth" ? wrap : change.id;
  const pools = new Set(
    decoded.pools.filter((p) => p.tokens.includes(token)).map((p) => p.pool),
  );
  if (!pools.size) return false;
  function reachable(starts, edges) {
    const seen = new Set(starts),
      queue = [...seen],
      adjacent = new Map();
    for (const edge of edges) {
      const a = buying ? edge.to : edge.from,
        b = buying ? edge.from : edge.to;
      if (!a || !b || a === zero || b === zero) continue;
      const next = adjacent.get(a) || [];
      next.push(b);
      adjacent.set(a, next);
    }
    for (let i = 0; i < queue.length; i++)
      for (const b of adjacent.get(queue[i]) || []) {
        if (!seen.has(b)) {
          seen.add(b);
          queue.push(b);
        }
      }
    return seen;
  }
  let starts = [owner];
  if (change.id === "eth") {
    const edges = [
      ...(BigInt(raw.value) > 0n ? [{ from: raw.from, to: raw.to }] : []),
      ...raw.native,
    ];
    const native = reachable(starts, edges);
    starts = decoded.wraps
      .filter((m) =>
        buying
          ? m.to === zero && native.has(m.from)
          : m.from === zero && native.has(m.to),
      )
      .map((m) => (buying ? m.from : m.to));
  }
  const connected = reachable(
    starts,
    decoded.moves.filter((m) => m.asset === token && m.amount > 0n),
  );
  return [...pools].some((p) => connected.has(p));
}
export function describe(raw, wallet) {
  const owner = lower(wallet);
  if (!owner) throw Error("address");
  const decoded = decodeRecord(raw);
  const deltas = new Map();
  const add = (id, value) => deltas.set(id, (deltas.get(id) || 0n) + value);
  const move = (m) => {
    if (m.from === owner) add(m.asset, -BigInt(m.amount));
    if (m.to === owner) add(m.asset, BigInt(m.amount));
  };
  const success = raw.ok === true;
  if (success) {
    decoded.moves.forEach(move);
    if (raw.nativeComplete) {
      move({ asset: "eth", from: raw.from, to: raw.to, amount: raw.value });
      raw.native.forEach((m) => move({ ...m, asset: "eth" }));
    }
  }
  const changes = [...deltas]
    .filter(([, n]) => n !== 0n)
    .map(([id, amount]) => ({ ...asset(raw, id), amount }));
  const incoming = changes.filter((x) => x.amount > 0n),
    outgoing = changes.filter((x) => x.amount < 0n);
  const contributes = (m) => m.from === owner || m.to === owner;
  const paired =
    incoming.length &&
    outgoing.length &&
    decoded.pools.length &&
    changes.every((x) => connectedToPool(x, raw, decoded, owner));
  const wrap =
    decoded.wraps.some(contributes) &&
    changes.length === 2 &&
    changes.every((x) => ["eth", networks[raw.chain].weth].includes(x.id)) &&
    !!incoming.length &&
    !!outgoing.length;
  const approval = decoded.approvals.find((a) => a.owner === owner);
  const fee = raw.from === owner && raw.fee != null ? BigInt(raw.fee) : 0n;
  let kind = "activity";
  const incomplete =
    !raw.nativeComplete &&
    (raw.from === owner || raw.to === owner || !!decoded.pools.length);
  if (!success) kind = "failed";
  else if (incomplete) kind = "partial";
  else if (paired && decoded.pools.length) kind = "swap";
  else if (wrap) kind = "wrap";
  else if (incoming.length && !outgoing.length) kind = "received";
  else if (outgoing.length && !incoming.length) kind = "sent";
  else if (!changes.length && approval) kind = "approval";
  const movements = [...decoded.moves.filter((m) => m.amount > 0n)];
  if (success && raw.nativeComplete && changes.some((x) => x.id === "eth")) {
    if (BigInt(raw.value) > 0n) movements.push({ from: raw.from, to: raw.to });
    movements.push(...raw.native.filter((m) => BigInt(m.amount) > 0n));
  }
  const counterparties = [
    ...new Set(
      movements
        .filter(contributes)
        .map((m) => (m.from === owner ? m.to : m.from))
        .filter((v) => v && v !== zero && v !== owner),
    ),
  ];
  if (
    !counterparties.length &&
    raw.from === owner &&
    raw.to !== owner &&
    raw.to
  )
    counterparties.push(raw.to);
  if (!counterparties.length && raw.to === owner && raw.from !== owner)
    counterparties.push(raw.from);
  return {
    kind,
    changes,
    incoming,
    outgoing,
    fee,
    pools: decoded.pools,
    approval,
    counterparties,
    owner,
    raw,
    relevant:
      changes.length > 0 ||
      !!approval ||
      raw.from === owner ||
      raw.to === owner,
  };
}
export function quantity(n, decimals, precision = 6) {
  const plain = formatUnits(n < 0n ? -n : n, decimals),
    [whole, fraction = ""] = plain.split(".");
  const grouping = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const clean = fraction.replace(/0+$/, "");
  if (!clean) return grouping;
  const nonzero = clean.search(/[1-9]/);
  const size = whole === "0" ? Math.max(precision, nonzero + 3) : precision;
  const shown = clean.slice(0, size).replace(/0+$/, "");
  return shown ? grouping + "." + shown : grouping;
}
export function summarize(entries) {
  const totals = new Map();
  const add = (side, change) => {
    const k = change.id;
    const item = totals.get(k) || {
      id: k,
      symbol: change.symbol,
      decimals: change.decimals,
      received: 0n,
      sent: 0n,
    };
    item[side] += change.amount < 0n ? -change.amount : change.amount;
    totals.set(k, item);
  };
  let conversions = 0,
    fee = 0n;
  for (const entry of entries) {
    if (entry.kind === "received")
      entry.incoming.forEach((x) => add("received", x));
    if (entry.kind === "sent") entry.outgoing.forEach((x) => add("sent", x));
    if (["swap", "wrap"].includes(entry.kind)) conversions++;
    fee += entry.fee;
  }
  return { totals: [...totals.values()], conversions, fee };
}
export function addressInput(input) {
  try {
    return getAddress(String(input).trim()).toLowerCase();
  } catch {
    return "";
  }
}
