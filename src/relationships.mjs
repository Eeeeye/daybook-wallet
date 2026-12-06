import { networks, quantity, short, summarize } from "./ledger.mjs";

export function paymentParty(row) {
  return ["sent", "received"].includes(row.kind) &&
    row.category !== "own" &&
    row.counterparties.length === 1
    ? row.counterparties[0]
    : "";
}

export function paymentGroups(rows) {
  const groups = new Map();
  for (const row of rows) {
    const address = paymentParty(row);
    if (!address) continue;
    if (!groups.has(address))
      groups.set(address, { address, entries: [], received: [], sent: [] });
    const group = groups.get(address);
    group.entries.push(row);
    group[row.kind].push(row);
  }
  return [...groups.values()].sort(
    (a, b) =>
      b.entries.length - a.entries.length ||
      b.entries[0].raw.time.localeCompare(a.entries[0].raw.time) ||
      a.address.localeCompare(b.address),
  );
}

// Keep familiar abbreviations when unique. Expand both addresses when their labels collide.
export function addressAbbreviations(rows) {
  const labels = new Map(),
    groups = new Map();
  for (const address of new Set(rows.flatMap((row) => row.counterparties))) {
    const label = short(address);
    const group = groups.get(label) || [];
    group.push(address);
    groups.set(label, group);
  }
  for (const [label, addresses] of groups) {
    if (addresses.length === 1) {
      labels.set(addresses[0], label);
      continue;
    }
    for (const address of addresses) {
      let size = 5;
      const make = (a) =>
        size >= 20 ? a : a.slice(0, 2 + size) + "…" + a.slice(-size);
      while (
        size < 20 &&
        addresses.some(
          (other) => other !== address && make(other) === make(address),
        )
      )
        size++;
      labels.set(address, make(address));
    }
  }
  return labels;
}

export function flowAmounts(rows, side) {
  return summarize(rows)
    .totals.filter((item) => item[side] > 0n)
    .map(
      (item) =>
        quantity(item[side], item.decimals, item.decimals) + " " + item.symbol,
    );
}

// Match one recorded lookalike to the closest actual USDC receipt on the same UTC day.
// Amounts and abbreviated senders find candidates. The token contract determines denomination.
export function similarDeposits(rows) {
  const candidates = new Map();
  for (const row of rows) {
    const address = paymentParty(row),
      asset = row.incoming[0];
    if (row.kind !== "received" || !address || row.incoming.length !== 1)
      continue;
    const official = asset.id === networks[row.raw.chain]?.usdc;
    if (!official && !asset.symbol.includes(" · ")) continue;
    const amount = quantity(asset.amount, asset.decimals, asset.decimals);
    const key = [
      row.raw.chain,
      row.owner,
      row.raw.time.slice(0, 10),
      short(address),
      amount,
    ].join("/");
    const group = candidates.get(key) || { actual: [], other: [] };
    group[official ? "actual" : "other"].push(row);
    candidates.set(key, group);
  }
  const pairs = [];
  for (const { actual, other } of candidates.values()) {
    for (const second of other) {
      const when = Date.parse(second.raw.time);
      const nearest = actual
        .filter((first) => paymentParty(first) !== paymentParty(second))
        .sort(
          (a, b) =>
            Math.abs(Date.parse(a.raw.time) - when) -
            Math.abs(Date.parse(b.raw.time) - when),
        )[0];
      if (nearest) pairs.push({ actual: nearest, other: second });
    }
  }
  return pairs.sort((a, b) => b.other.raw.time.localeCompare(a.other.raw.time));
}
