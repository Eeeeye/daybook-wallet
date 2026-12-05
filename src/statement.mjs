import { checkAdvice } from "./advice.mjs";
import { describe, summarize } from "./ledger.mjs";

export const categories = [
  "unknown",
  "work",
  "reimbursement",
  "expense",
  "personal",
  "own",
];
export function review(entry, annotation, issuer) {
  const eligible = ["sent", "received"].includes(entry.kind);
  const verified = issuer
    ? checkAdvice(entry, issuer.advice, issuer.signer)
    : null;
  const category =
    eligible && !verified && categories.includes(annotation?.category)
      ? annotation.category
      : "unknown";
  const memo =
    typeof annotation?.memo === "string"
      ? annotation.memo.trim().slice(0, 160)
      : "";
  const classified = !!verified || category !== "unknown";
  return {
    ...entry,
    verified,
    category,
    memo,
    needsReview: eligible && !classified,
  };
}
export function journalRows(workspace, notes) {
  const seen = new Set();
  return workspace.records
    .filter((raw) => {
      if (seen.has(raw.hash)) return false;
      seen.add(raw.hash);
      return true;
    })
    .map((raw) => {
      const item = describe(raw, workspace.wallet);
      const key = noteKey(workspace, raw.hash),
        prior = notes[key] ?? workspace.labelsByHash?.[raw.hash];
      return review(item, prior, workspace.issuers?.[raw.hash]);
    })
    .filter((x) => x.relevant)
    .sort(
      (a, b) =>
        Date.parse(b.raw.time) - Date.parse(a.raw.time) ||
        b.raw.block - a.raw.block,
    );
}
export const noteKey = (w, hash) =>
  [
    w.example ? "example" : "public",
    w.chain,
    w.wallet.toLowerCase(),
    hash,
  ].join("/");
export function statement(rows) {
  const external = rows.filter((x) => x.category !== "own"),
    amounts = summarize(external).totals;
  const parts = new Map(),
    spending = new Map();
  for (const row of external.filter((x) => x.kind === "received")) {
    for (const change of row.incoming) {
      const p = parts.get(change.id) || {
        ...change,
        work: 0n,
        reimbursement: 0n,
        personal: 0n,
        unknown: 0n,
      };
      if (row.verified) {
        p.work += row.verified.work;
        p.reimbursement += row.verified.reimbursement;
      } else
        p[
          ["work", "reimbursement", "personal"].includes(row.category)
            ? row.category
            : "unknown"
        ] += change.amount;
      parts.set(change.id, p);
    }
  }
  for (const row of external.filter((x) => x.kind === "sent"))
    for (const change of row.outgoing) {
      const p = spending.get(change.id) || {
        ...change,
        expense: 0n,
        personal: 0n,
        unknown: 0n,
      };
      p[
        ["expense", "personal"].includes(row.category)
          ? row.category
          : "unknown"
      ] -= change.amount;
      spending.set(change.id, p);
    }
  return {
    amounts,
    parts,
    spending,
    conversions: rows.filter((x) => ["swap", "wrap"].includes(x.kind)).length,
    review: rows.filter((x) => x.needsReview).length,
    fee: rows.reduce((a, x) => a + x.fee, 0n),
  };
}
