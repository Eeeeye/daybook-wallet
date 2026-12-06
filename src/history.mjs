import { validHash } from "./ledger.mjs";

const sources = ["transactions", "token-transfers", "internal-transactions"];
const order = (a, b) =>
  b.block - a.block || b.position - a.position || a.hash.localeCompare(b.hash);
function indexed(item, source) {
  if (
    source === "internal-transactions" &&
    (item.success !== true ||
      item.error ||
      !["call", "create", "create2", "selfdestruct", "suicide"].includes(
        item.type,
      ) ||
      !/^0*[1-9]\d*$/.test(String(item.value)))
  )
    return null;
  if (
    source === "token-transfers" &&
    item.token?.type &&
    item.token.type !== "ERC-20"
  )
    return null;
  const hash = item.transaction_hash || item.hash;
  const block = Number(item.block_number);
  if (!validHash(hash) || !Number.isSafeInteger(block) || block <= 0)
    return null;
  return {
    hash: hash.toLowerCase(),
    block,
    position: Number(item.transaction_index ?? item.position) || 0,
  };
}

// Keep each index's unconsumed entries. A transfer can appear in multiple indexes,
// and a single batch transaction can occupy a whole token-transfer page.
export async function nextHistoryPage(
  loadPage,
  { cursor, seen = [], limit = 6, signal } = {},
) {
  const known = new Set(seen);
  const state = sources.map((_, i) => {
    const old = cursor?.[i];
    return {
      started: old?.started === true,
      next: old?.next || null,
      pending: Array.isArray(old?.pending)
        ? old.pending.filter(
            (x) => validHash(x?.hash) && Number.isSafeInteger(x.block),
          )
        : [],
    };
  });
  const blocked = new Set(),
    pageReads = [0, 0, 0],
    hashes = [];
  let progressed = false;
  function discard(stream) {
    stream.pending = stream.pending.filter((x) => !known.has(x.hash));
  }
  async function refill(stream, i) {
    discard(stream);
    while (
      !stream.pending.length &&
      (!stream.started || stream.next) &&
      !blocked.has(i)
    ) {
      // Yield a resumable cursor on unusually sparse index pages.
      if (pageReads[i] >= 4) {
        blocked.add(i);
        return;
      }
      pageReads[i]++;
      try {
        const data = await loadPage(sources[i], stream.next, signal);
        if (!Array.isArray(data?.items)) throw Error("network");
        const next = data.next_page_params || null;
        if (next && JSON.stringify(next) === JSON.stringify(stream.next))
          throw Error("network");
        stream.pending = [
          ...new Map(
            data.items
              .map((x) => indexed(x, sources[i]))
              .filter(Boolean)
              .map((x) => [x.hash, x]),
          ).values(),
        ].sort(order);
        stream.started = true;
        stream.next = next;
        progressed = true;
        discard(stream);
      } catch (error) {
        if (signal?.aborted) throw error;
        blocked.add(i);
      }
    }
  }
  while (hashes.length < limit) {
    signal?.throwIfAborted();
    await Promise.all(state.map(refill));
    const candidate = state
      .map((s) => s.pending[0])
      .filter(Boolean)
      .sort(order)[0];
    if (!candidate) break;
    hashes.push(candidate.hash);
    known.add(candidate.hash);
    progressed = true;
  }
  if (!progressed && blocked.size) throw Error("network");
  state.forEach(discard);
  const more = state.some(
    (s) => s.pending.length > 0 || !s.started || !!s.next,
  );
  return { hashes, cursor: state, more, partial: blocked.size > 0 };
}
