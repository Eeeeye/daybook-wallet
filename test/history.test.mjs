import test from "node:test";
import assert from "node:assert/strict";
import deposits from "../src/deposits.json" with { type: "json" };
import { nextHistoryPage } from "../src/history.mjs";
import { readWalletPage } from "../src/wallet.mjs";

const hash = (n) => "0x" + n.toString(16).padStart(64, "0");
const item = (n, props = {}) => ({
  transaction_hash: hash(n),
  block_number: n,
  ...props,
});
const reply = (items, next = null) => ({ items, next_page_params: next });
const internal = (n, props = {}) =>
  item(n, { type: "call", value: "10", success: true, ...props });

test("wallet pages merge three indexes by recency and resume unused items without duplicates", async () => {
  const load = async (source, cursor) => {
    if (source === "transactions")
      return cursor
        ? reply([item(4), item(2)])
        : reply([item(9), item(8)], { block_number: "8" });
    if (source === "token-transfers")
      return reply([
        item(12, { token: { type: "ERC-721" } }),
        item(10),
        item(9),
        item(9),
        item(5),
      ]);
    return reply([
      internal(13, { success: false }),
      internal(11, { value: "0" }),
      internal(7),
      internal(6, { type: "delegatecall" }),
      internal(5),
    ]);
  };
  const first = await nextHistoryPage(load, { limit: 3 });
  assert.deepEqual(first.hashes, [10, 9, 8].map(hash));
  assert.equal(first.more, true);
  const second = await nextHistoryPage(load, {
    limit: 3,
    seen: first.hashes,
    cursor: first.cursor,
  });
  assert.deepEqual(second.hashes, [7, 5, 4].map(hash));
  const last = await nextHistoryPage(load, {
    limit: 3,
    seen: [...first.hashes, ...second.hashes],
    cursor: second.cursor,
  });
  assert.deepEqual(last.hashes, [hash(2)]);
  assert.equal(last.more, false);
  assert.equal(last.partial, false);
});

test("an unavailable index is retried without duplicating successful indexes", async () => {
  let failed = true;
  const load = async (source) => {
    if (source === "transactions" && failed) throw Error("busy");
    return reply(
      source === "transactions"
        ? [item(5), item(3)]
        : source === "token-transfers"
          ? [item(3)]
          : [],
    );
  };
  const first = await nextHistoryPage(load);
  assert.equal(first.partial, true);
  assert.equal(first.more, true);
  assert.deepEqual(first.hashes, [hash(3)]);
  failed = false;
  const recovered = await nextHistoryPage(load, {
    cursor: first.cursor,
    seen: first.hashes,
  });
  assert.deepEqual(recovered.hashes, [hash(5)]);
  assert.equal(recovered.more, false);
  assert.equal(recovered.partial, false);
  await assert.rejects(
    nextHistoryPage(async () => {
      throw Error("network");
    }),
  );
});

test("partially loaded receipts retry successfully and refresh preserves the merged wallet", async () => {
  const [a, b] = deposits.records;
  const args = { chain: 1, wallet: deposits.wallet };
  let tries = 0;
  const transaction = async (_chain, h) => {
    if (h === b.hash && tries++ === 0) throw Error("busy");
    return h === a.hash ? a : b;
  };
  const index = async (_chain, _wallet, _sig, opts) => ({
    hashes: opts.cursor ? [] : [a.hash, b.hash],
    cursor: [{ started: true }],
    more: false,
    partial: false,
  });
  const first = await readWalletPage(args, { index, transaction });
  assert.equal(first.partial, true);
  assert.deepEqual(first.missing, [b.hash]);
  const recovered = await readWalletPage(
    { ...args, previous: first },
    { index, transaction },
  );
  assert.equal(recovered.partial, false);
  assert.deepEqual(
    recovered.records.map((r) => r.hash),
    [a.hash, b.hash],
  );
  const refreshed = await readWalletPage(
    { ...args, previous: recovered, refresh: true },
    {
      index,
      transaction: async (_c, h) => ({
        ...[a, b].find((e) => e.hash === h),
        nativeComplete: false,
      }),
    },
  );
  assert.deepEqual(refreshed.records, recovered.records);
});

test("refreshing an unchanged head retains the end of a wallet, but an unseen indexed hash reopens history", async () => {
  const previous = {
    records: deposits.records,
    history: [{ started: true, next: null, pending: [] }],
    more: false,
  };
  const args = { chain: 1, wallet: deposits.wallet, previous, refresh: true };
  const top = deposits.records[0];
  const transaction = async () => top;
  let buffered = deposits.records[1].hash;
  const index = async () => ({
    hashes: [top.hash],
    more: true,
    partial: false,
    cursor: [
      { started: true, next: null, pending: [{ hash: buffered, block: 1 }] },
    ],
  });
  const checked = await readWalletPage(args, { index, transaction });
  assert.equal(checked.more, false);
  assert.deepEqual(checked.history, previous.history);
  buffered = hash(123);
  const extended = await readWalletPage(args, { index, transaction });
  assert.equal(extended.more, true);
  assert.equal(extended.history[0].pending[0].hash, buffered);
});

test("an empty wallet is distinct from an index failure and an unrelated indexed transfer", async () => {
  const args = {
    chain: 1,
    wallet: "0x1111111111111111111111111111111111111111",
  };
  const raw = deposits.records[1];
  const index = async () => ({
    hashes: [raw.hash],
    cursor: [],
    partial: false,
    more: false,
  });
  const empty = await readWalletPage(args, {
    index,
    transaction: async () => raw,
  });
  assert.deepEqual(empty.records, []);
  assert.deepEqual(empty.ignored, [raw.hash]);
  await assert.rejects(
    readWalletPage(args, {
      index,
      transaction: async () => {
        throw Error("unavailable");
      },
    }),
  );
  const pending = await readWalletPage(args, {
    index: async () => ({ ...(await index()), more: true }),
    transaction: async () => {
      throw Error("busy");
    },
  });
  assert.equal(pending.more, true);
  assert.deepEqual(pending.missing, [raw.hash]);
});
