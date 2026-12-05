import { parseUnits } from "ethers";

// Only compare exact amounts. A symbol with an unverified token address suffix will not match.
const value = "(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\\.[0-9]+)?";
const token = "USDC|USDT|WETH|WBTC|ETH";
const units = new RegExp(
  "(?<![\\w.,-])(" +
    value +
    ")\\s*(" +
    token +
    ")(?![a-zA-Z0-9]|\\.[a-zA-Z0-9])|(?<![a-zA-Z0-9.])(" +
    token +
    ")\\s*(" +
    value +
    ")(?!\\w|[.,][0-9])",
  "gi",
);
export function readReference(input) {
  const text = String(input).trim().slice(0, 1200);
  const amounts = new Map();
  for (const match of text.matchAll(units)) {
    const symbol = (match[2] || match[3]).toUpperCase(),
      raw = (match[1] || match[4]).replaceAll(",", "");
    try {
      const decimals = { USDC: 6, USDT: 6, WBTC: 8, ETH: 18, WETH: 18 }[symbol],
        n = parseUnits(raw, decimals);
      if (n > 0n) amounts.set(symbol + "/" + n, { symbol, n });
    } catch {
      throw Error("singleamount");
    }
  }
  if (amounts.size !== 1) throw Error("singleamount");
  const dates = [...new Set(text.match(/\b\d{4}-\d{2}-\d{2}\b/g) || [])],
    hashes = [
      ...new Set(
        (text.match(/0x[a-f0-9]{64}\b/gi) || []).map((x) => x.toLowerCase()),
      ),
    ];
  if (dates.length > 1 || hashes.length > 1) throw Error("onereference");
  return { ...[...amounts.values()][0], day: dates[0], hash: hashes[0] };
}
export function withinReference(e, { hash, day }) {
  return (
    (!hash || e.raw.hash === hash) && (!day || e.raw.time.slice(0, 10) === day)
  );
}
export function matchReference(input, rows, direction) {
  return paymentsMatching(readReference(input), rows, direction);
}
export function paymentsMatching(reference, rows, direction) {
  const { symbol, n } = reference;
  return rows
    .filter((e) => e.kind === direction && withinReference(e, reference))
    .filter((e) =>
      (direction === "received" ? e.incoming : e.outgoing).some(
        (x) =>
          x.symbol === symbol && (x.amount < 0n ? -x.amount : x.amount) === n,
      ),
    );
}
