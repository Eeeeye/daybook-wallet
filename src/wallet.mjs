import { describe } from "./ledger.mjs";
import { recentHashes, loadTransaction } from "./network.mjs";

export async function readWalletPage(
  { chain, wallet, previous, refresh = false, signal, onProgress = () => {} },
  { index = recentHashes, transaction = loadTransaction } = {},
) {
  const records = new Map((previous?.records || []).map((r) => [r.hash, r]));
  const ignored = new Set(previous?.ignored || []),
    missing = new Set(previous?.missing || []);
  const known = new Set([...records.keys(), ...ignored, ...missing]);
  const page = await index(chain, wallet, signal, {
    cursor: refresh ? null : previous?.history,
    seen: refresh ? [] : known,
  });
  // Refreshing an unchanged head must retain the cursor for earlier activity.
  const sameHead =
    refresh &&
    Array.isArray(previous?.history) &&
    typeof previous.more === "boolean" &&
    !previous.partial &&
    !page.partial &&
    page.hashes.every((hash) => known.has(hash)) &&
    page.cursor.every((stream) =>
      (stream.pending || []).every((entry) => known.has(entry.hash)),
    );
  const wanted = [...new Set([...page.hashes, ...[...missing].slice(0, 6)])];
  for (let i = 0; i < wanted.length; i += 2) {
    signal?.throwIfAborted();
    const batch = wanted.slice(i, i + 2);
    const receipts = await Promise.allSettled(
      batch.map((h) => transaction(chain, h, signal)),
    );
    signal?.throwIfAborted();
    for (const [j, result] of receipts.entries()) {
      const hash = batch[j];
      missing.delete(hash);
      if (result.status !== "fulfilled") {
        missing.add(hash);
        continue;
      }
      const raw = result.value,
        old = records.get(hash);
      const entry = describe(raw, wallet);
      // A transient trace failure must not discard a previously complete receipt for the same block.
      if (
        old?.nativeComplete &&
        !raw.nativeComplete &&
        old.block === raw.block &&
        (!old.blockHash || !raw.blockHash || old.blockHash === raw.blockHash)
      )
        continue;
      if (entry.relevant) {
        records.set(hash, raw);
        ignored.delete(hash);
        if (entry.kind === "partial") missing.add(hash);
      } else if (!raw.nativeComplete) {
        missing.add(hash);
      } else {
        records.delete(hash);
        ignored.add(hash);
      }
    }
    onProgress(Math.min(i + 2, wanted.length), wanted.length);
  }
  if (
    !previous &&
    !records.size &&
    !page.more &&
    (missing.size || page.partial)
  )
    throw Error("network");
  return {
    records: [...records.values()],
    ignored: [...ignored],
    missing: [...missing],
    history: sameHead ? previous.history : page.cursor,
    more: sameHead ? previous.more : page.more,
    partial: page.partial || missing.size > 0,
  };
}
