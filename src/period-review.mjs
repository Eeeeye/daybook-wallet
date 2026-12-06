import { networks, quantity } from "./ledger.mjs";
import { liveUsdcChange, verifyPoolAtTrade } from "./network.mjs";
import { similarDeposits } from "./relationships.mjs";

// The monthly statement can contain more than one lookalike for the same payment.
// Verify each affected receipt once, and each distinct pool within a swap once.
export function planPeriodReview(rows) {
  const deposits = new Map();
  const otherTokens = new Set();
  for (const { actual, other } of similarDeposits(rows)) {
    deposits.set(actual.raw.hash, actual);
    deposits.set(other.raw.hash, other);
    otherTokens.add(other.raw.hash);
  }
  const checks = [...deposits.values()].map((row) => ({ type: "usdc", row }));
  for (const row of rows.filter((r) => r.kind === "swap")) {
    const pools = new Map(row.pools.map((p) => [p.pool, p]));
    for (const pool of pools.values()) checks.push({ type: "pool", row, pool });
  }
  const pending = rows.filter(
    (r) =>
      r.kind === "received" && r.needsReview && !otherTokens.has(r.raw.hash),
  );
  return { checks, pending };
}

export async function verifyReviewItem(
  check,
  signal,
  tools = { liveUsdcChange, verifyPoolAtTrade },
) {
  const { row, pool, type } = check;
  const { chain, hash, block } = row.raw;
  const result = {
    type,
    chain,
    hash,
    block,
    receipt: networks[chain].explorer + "/tx/" + hash,
  };
  try {
    if (type === "usdc") {
      const token = networks[chain].usdc;
      const observed = await tools.liveUsdcChange(row.raw, row.owner, signal);
      const expected =
        row.incoming.find((asset) => asset.id === token)?.amount ?? 0n;
      if (observed !== expected) throw Error("inconsistent");
      return {
        ...result,
        status: "verified",
        token,
        units: observed.toString(),
        decimals: 6,
        usdc: quantity(observed, 6, 6),
      };
    }
    const proof = await tools.verifyPoolAtTrade(row.raw, pool, signal);
    return { ...result, status: "verified", ...proof };
  } catch (error) {
    if (signal?.aborted) throw error;
    return {
      ...result,
      status: error.message === "inconsistent" ? "conflict" : "unavailable",
    };
  }
}
