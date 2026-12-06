import example from "./example.json";
import mainnet from "./mainnet.json";
import depositReceipts from "./deposits.json";
import {
  addressAbbreviations,
  paymentParty,
  similarDeposits,
} from "./relationships.mjs";
import { mountInspector } from "./inspector.mjs";
import {
  addressInput,
  describe,
  lower,
  networks,
  quantity,
  short,
  validHash,
} from "./ledger.mjs";
import { checkAdvice } from "./advice.mjs";
import { categories, journalRows, noteKey, statement } from "./statement.mjs";
import { ensIdentity, loadTransaction, verifyPoolAtTrade } from "./network.mjs";
import { readWalletPage } from "./wallet.mjs";
import { discoverJournal, investigate } from "./reader.mjs";
import { matchReference } from "./match.mjs";
import { answerQuestion } from "./questions.mjs";
import { text } from "./words.mjs";

const $ = (id) => document.getElementById(id);
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem("daybook.v1." + key)) ?? fallback;
  } catch {
    return fallback;
  }
}
function write(key, value) {
  try {
    localStorage.setItem("daybook.v1." + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
const query = new URLSearchParams(location.search);
let lang = (query.get("lang") || read("language", "en")) === "zh" ? "zh" : "en";
const tr = (k) => text(k, lang);
const sample = {
  id: "example",
  example: true,
  chain: 1,
  wallet: example.wallet,
  records: example.records,
  issuers: {
    [example.advice.message.transactionHash]: {
      advice: example.advice,
      signer: example.studio,
    },
  },
};
const real = {
  id: "real",
  chain: 1,
  wallet: mainnet.from,
  records: [mainnet],
  archived: true,
};
const deposits = {
  id: "deposits",
  chain: 1,
  wallet: depositReceipts.wallet,
  records: depositReceipts.records,
  archived: true,
};
const builtins = [sample, deposits, real];
const validWorkspace = (w) =>
  w &&
  ["wallet", "tx"].includes(w.mode) &&
  networks[w.chain] &&
  lower(w.wallet) &&
  Array.isArray(w.records) &&
  (w.mode === "wallet" || w.records.length > 0) &&
  w.records.every(
    (r) =>
      validHash(r.hash) &&
      r.chain === w.chain &&
      Array.isArray(r.logs) &&
      Array.isArray(r.native) &&
      typeof r.time === "string",
  );
let imports = read("imports", []);
imports = Array.isArray(imports)
  ? imports.filter(validWorkspace).slice(0, 4)
  : [];
let notes = read("notes", {});
if (!notes || typeof notes !== "object" || Array.isArray(notes)) notes = {};
let proofs = read("proofs", {});
if (!proofs || typeof proofs !== "object" || Array.isArray(proofs)) proofs = {};
let aliases = read("aliases", {});
if (!aliases || typeof aliases !== "object" || Array.isArray(aliases))
  aliases = {};
let workspace =
  [...builtins, ...imports].find((w) => w.id === query.get("view")) || sample;
let asked = "",
  dealingWith = "";
let period = "",
  filter = "all",
  search = "",
  selected = "",
  selectedAsset = "",
  side = "received",
  mode = "wallet",
  importRun = 0,
  abort;
let allEntries = [],
  depositPairs = [],
  pairByHash = new Map(),
  abbreviated = new Map(),
  current = [],
  visible = [],
  focused = null,
  toastTimer;
const identityCache = new Map(),
  identityRequests = new Map();
let historyController;
const inspector = mountInspector({
  context: () => ({
    rows: allEntries,
    pairs: depositPairs,
    current,
    period,
    lang,
    chain: workspace.chain,
    wallet: workspace.wallet,
    periodText: $("period").selectedOptions[0]?.textContent || tr("alltime"),
    name: displayName,
    alias: aliasFor,
    ens: (address) => verifiedName(workspace.chain, address),
  }),
  openReceipt: openEntry,
  saveAlias(address, value) {
    const key = aliasKey(address);
    if (value) aliases[key] = value.slice(0, 40);
    else delete aliases[key];
    const saved = write("aliases", aliases);
    render();
    return saved;
  },
});
const marks = {
  received: "↙",
  sent: "↗",
  swap: "⇄",
  wrap: "⇅",
  approval: "✓",
  failed: "×",
  partial: "?",
  activity: "·",
};
const dateFormat = (date, opts) =>
  new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en-US", {
    ...opts,
    timeZone: "UTC",
  }).format(new Date(date));
const qty = (x, full = false) =>
  quantity(x.amount, x.decimals, full ? x.decimals : Math.min(8, x.decimals));
function toast(s) {
  $("notice").textContent = s;
  $("notice").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("notice").hidden = true), 3300);
}
const identityKey = (chain, address) => chain + "/" + lower(address);
function verifiedName(chain, address) {
  const identity = identityCache.get(identityKey(chain, address));
  return identity?.confirmed ? identity.name : "";
}
function addressIdentity(chain, address) {
  const key = identityKey(chain, address);
  if (identityCache.has(key)) return Promise.resolve(identityCache.get(key));
  if (!identityRequests.has(key))
    identityRequests.set(
      key,
      ensIdentity(address, chain)
        .then((info) => {
          identityCache.set(key, info);
          return info;
        })
        .finally(() => identityRequests.delete(key)),
    );
  return identityRequests.get(key);
}
const aliasKey = (address) =>
  [
    workspace.example ? "sample" : "public",
    workspace.chain,
    workspace.wallet.toLowerCase(),
    address,
  ].join("/");
const aliasFor = (address) =>
  typeof aliases[aliasKey(address)] === "string"
    ? aliases[aliasKey(address)]
    : "";
function displayName(addr) {
  if (!addr) return "—";
  if (aliasFor(addr)) return aliasFor(addr);
  if (workspace.example && example.labels[addr])
    return addr === example.studio ? tr("studio") : example.labels[addr];
  return (
    verifiedName(workspace.chain, addr) || abbreviated.get(addr) || short(addr)
  );
}
function counter(e) {
  return e.counterparties.length === 1 ? displayName(e.counterparties[0]) : "";
}
function seeded() {
  const map = {},
    issuers = { ...workspace.issuers };
  if (workspace.example)
    for (const [hash, words] of Object.entries(example.notes))
      map[hash] = { memo: words[lang], category: "expense" };
  for (const raw of workspace.records) {
    const proof = proofs[noteKey(workspace, raw.hash)];
    if (proof) issuers[raw.hash] = proof;
  }
  return { ...workspace, labelsByHash: map, issuers };
}
function title(e) {
  if (e.verified && workspace.example)
    return e.raw.hash === example.advice.message.transactionHash
      ? tr("studio")
      : tr("reimbtitle");
  if (e.memo) return e.memo;
  if (e.kind === "swap")
    return (
      e.outgoing.map((x) => x.symbol).join(" + ") +
      " → " +
      e.incoming.map((x) => x.symbol).join(" + ")
    );
  const party = paymentParty(e);
  const name =
    party && (!workspace.example || aliasFor(party)) && displayName(party);
  if (name && e.kind === "received")
    return lang === "zh" ? "来自 " + name : "From " + name;
  if (name && e.kind === "sent")
    return lang === "zh" ? "付给 " + name : "To " + name;
  if (e.kind === "received" && e.needsReview) return tr("unlabeled");
  return tr(e.kind === "activity" ? "other" : e.kind);
}
function subtitle(e) {
  if (pairByHash.get(e.raw.hash)?.other === e) return tr("othercoin");
  if (e.verified) return tr("signed");
  if (e.kind === "swap") return "Uniswap v" + e.pools[0].version;
  if (e.category === "own") return tr("own");
  if (paymentParty(e) && aliasFor(paymentParty(e)))
    return (
      tr("privatelabel") +
      " · " +
      (abbreviated.get(paymentParty(e)) || short(paymentParty(e)))
    );
  if (e.memo || e.category !== "unknown") return tr("notestag");
  if (e.needsReview)
    return (
      tr("review") + (workspace.example && counter(e) ? " · " + counter(e) : "")
    );
  return tr(
    e.kind === "approval"
      ? "spendlimit"
      : e.kind === "wrap"
        ? "wrap"
        : "neutral",
  );
}
function primaryAmount(e) {
  return e.incoming[0] || e.outgoing[0];
}
function amountMarkup(x, full = false) {
  return x
    ? esc((x.amount > 0n ? "+" : "−") + qty(x, full) + " " + x.symbol)
    : "—";
}
const status = (id, msg, err = false) => {
  const el = $(id);
  el.textContent = msg;
  el.classList.toggle("error", err);
};
function workspaceName(w) {
  if (w.id === "deposits") return tr("depositcase");
  return w.example
    ? tr("sample")
    : w.id === "real"
      ? tr("actual")
      : w.name || short(w.wallet);
}
function periodList() {
  return [...new Set(workspace.records.map((r) => r.time.slice(0, 7)))]
    .sort()
    .reverse();
}
function relocate(newWorkspace = false) {
  try {
    const url = new URL(location.href);
    url.searchParams.set("lang", lang);
    url.searchParams.set("view", workspace.id);
    if (!workspace.example) url.searchParams.delete("ask");
    if (newWorkspace)
      for (const key of ["compare", "proof", "agent", "chain", "ask", "review"])
        url.searchParams.delete(key);
    history.replaceState(null, "", url);
  } catch {}
}
function activate(w) {
  if ($("mobile-sheet").open) $("mobile-sheet").close();
  if ($("activity-inspector").open) $("activity-inspector").close();
  historyController?.abort();
  historyController = null;
  $("history-status").textContent = "";
  workspace = w;
  period = "";
  filter = "all";
  search = "";
  selected = "";
  selectedAsset = "";
  side = "received";
  $("search").value = "";
  asked = "";
  dealingWith = "";
  $("question").value = "";
  $("ask-progress").textContent = "";
  $("ask-investigate").disabled = false;
  relocate(true);
  render();
}
async function enrichNames(w) {
  if (!w.mode || workspace !== w) return;
  const rows = journalRows(w, {}).filter(
    (e) =>
      ["received", "sent"].includes(e.kind) && e.counterparties.length === 1,
  );
  const parties = [...new Set(rows.map((e) => e.counterparties[0]))].slice(
    0,
    6,
  );
  for (let i = 0; i < parties.length && workspace === w; i += 2) {
    const names = await Promise.allSettled(
      parties.slice(i, i + 2).map((a) => addressIdentity(w.chain, a)),
    );
    if (workspace !== w) return;
    if (!names.some((r) => r.status === "fulfilled" && r.value.name)) continue;
    const before = focused?.raw.hash;
    list();
    if (before !== focused?.raw.hash) receipt();
    else if (focused) {
      const heading = $("receipt").querySelector("h2");
      if (heading) heading.textContent = title(focused);
      const field = $("party-value");
      if (field && focused.counterparties.length === 1)
        field.textContent = focused.counterparties[0];
    }
    inspector.updateHighlights();
    showAnswer();
  }
}
function translators() {
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  document.title = "Daybook · " + tr("title");
  for (const el of document.querySelectorAll("[data-t]"))
    el.textContent = tr(el.dataset.t);
  $("language").textContent = lang === "en" ? "中文" : "English";
  $("search").placeholder = tr("search");
  $("search").setAttribute("aria-label", tr("search"));
  $("cancel-import").setAttribute("aria-label", tr("cancel"));
  const wks = [...builtins, ...imports];
  $("workspace").innerHTML = wks
    .map(
      (w) =>
        '<option value="' +
        esc(w.id) +
        '">' +
        esc(workspaceName(w)) +
        "</option>",
    )
    .join("");
  $("workspace").value = workspace.id;
  const months = periodList();
  if (!period || (!months.includes(period) && period !== "all"))
    period = months[0] || "all";
  $("period").innerHTML =
    months
      .map(
        (m) =>
          '<option value="' +
          esc(m) +
          '">' +
          esc(
            dateFormat(m + "-15T12:00:00Z", { month: "long", year: "numeric" }),
          ) +
          "</option>",
      )
      .join("") +
    (months.length !== 1 || period === "all"
      ? '<option value="all">' + tr("alltime") + "</option>"
      : "");
  $("period").value = period;
  $("scope").textContent = workspace.example
    ? tr("scopesample")
    : workspace.id === "deposits"
      ? tr("scopecase")
      : workspace.id === "real"
        ? workspace.archived
          ? tr("scopecapture")
          : "Ethereum · " + tr("loaded")
        : networks[workspace.chain].name +
          " · " +
          (workspace.name || short(workspace.wallet)) +
          " · " +
          (workspace.mode === "wallet"
            ? lang === "zh"
              ? "已载入 " + workspace.records.length + " 笔。 "
              : workspace.records.length + " loaded. "
            : "") +
          tr("onlyloaded") +
          (workspace.partial ? " " + tr("partialload") : "");
  for (const b of document.querySelectorAll("[data-filter]")) {
    b.textContent = tr(
      b.dataset.filter === "swap" ? "swapfilter" : b.dataset.filter,
    );
    b.setAttribute("aria-pressed", String(filter === b.dataset.filter));
  }
  $("example-mainnet").hidden = workspace.id === "real";
  $("open-review").hidden = workspace.example;
  $("open-review").textContent =
    lang === "zh" ? "核对这期账单" : "Check this statement";
  $("compare-example").hidden = workspace.id === "deposits";
  $("compare-example").href = "?lang=" + lang + "&view=deposits";
  $("case-wallet").hidden = workspace.id !== "deposits";
  $("case-wallet").href = "?lang=" + lang + "&view=wallet-1-" + deposits.wallet;
  $("close-inspector").setAttribute("aria-label", tr("cancel"));
  $("history-actions").hidden = workspace.mode !== "wallet";
  $("load-older").hidden =
    workspace.more === false && !workspace.missing?.length;
  $("load-older").disabled = $("refresh-wallet").disabled = !!historyController;
  $("reset-example").hidden = !workspace.example;
  $("close-receipt").setAttribute("aria-label", tr("cancel"));
  $("close-match").setAttribute("aria-label", tr("cancel"));
  $("use-example").hidden = !workspace.example;
  $("sample-question").textContent = tr(
    workspace.example
      ? "askdeposit"
      : workspace.id === "deposits"
        ? "asksimilar"
        : workspace.id === "real"
          ? "askexchanges"
          : "askreceived",
  );
  for (const el of document.querySelectorAll("[data-side]")) {
    el.textContent = tr(el.dataset.side === "sent" ? "sideout" : "sidein");
    el.setAttribute("aria-pressed", String(el.dataset.side === side));
  }
}
function overview() {
  const stats = statement(current),
    out = side === "sent",
    parts = [...(out ? stats.spending : stats.parts).values()].sort((a, b) =>
      a.id === networks[workspace.chain].usdc
        ? -1
        : b.id === networks[workspace.chain].usdc
          ? 1
          : a.symbol.localeCompare(b.symbol),
    );
  $("money-title").textContent = tr(out ? "spent" : "incoming");
  $("purpose-title").textContent = tr(out ? "where" : "breakdown");
  const picked = parts.find((p) => p.id === selectedAsset) || parts[0];
  selectedAsset = picked?.id || "";
  $("asset").hidden = parts.length < 2;
  $("asset").innerHTML = parts
    .map(
      (p) => '<option value="' + esc(p.id) + '">' + esc(p.symbol) + "</option>",
    )
    .join("");
  $("asset").value = selectedAsset;
  const slices = picked
    ? (out
        ? ["expense", "personal", "unknown"]
        : ["work", "reimbursement", "personal", "unknown"]
      )
        .map((key) => [key, picked[key]])
        .filter(([, v]) => v > 0n)
    : [];
  const total = slices.reduce((s, [, v]) => s + v, 0n);
  $("headline").innerHTML = picked
    ? esc(quantity(total, picked.decimals)) +
      "<small>" +
      esc(picked.symbol) +
      "</small>"
    : "0";
  const incomplete = current.some((e) => e.kind === "partial");
  $("balance-foot").textContent = incomplete
    ? tr("partialtotals")
    : out
      ? tr("networktotal") + " · " + quantity(stats.fee, 18, 12) + " ETH"
      : tr("excludes");
  $("break-bars").hidden = !picked;
  $("break-bars").innerHTML = slices
    .map(
      ([k, v]) =>
        '<i class="tone-' +
        k +
        '" style="flex:' +
        Number((v * 10000n) / total) +
        '"></i>',
    )
    .join("");
  $("break-items").innerHTML = picked
    ? slices
        .map(
          ([k, v]) =>
            '<div class="break-line"><i class="dot tone-' +
            k +
            '"></i><span>' +
            tr(k) +
            "</span><strong>" +
            esc(quantity(v, picked.decimals)) +
            "</strong></div>",
        )
        .join("")
    : '<p class="muted fine">' +
      tr(out ? "nosent" : "noincome") +
      '</p><div class="break-line empty-line"><span>' +
      tr("converted") +
      "</span><strong>" +
      stats.conversions +
      '</strong></div><div class="break-line empty-line"><span>' +
      tr("networktotal") +
      "</span><strong>" +
      quantity(stats.fee, 18, 12) +
      " ETH</strong></div>";
  $("entry-count").textContent =
    current.length + " " + tr(current.length === 1 ? "entry" : "entries");
  $("review-next").hidden =
    out || !current.some((e) => e.needsReview && e.kind === "received");
  $("review-next").textContent = tr("reviewdeposit") + " ↗";
  const fragments = [];
  for (const p of parts) {
    const keys = out
      ? ["expense", "personal", "unknown"]
      : ["work", "reimbursement", "personal", "unknown"];
    const total = keys.reduce((sum, k) => sum + p[k], 0n);
    if (!total) continue;
    const descriptions = {
      work: "in work income",
      reimbursement: "in reimbursements",
      personal: "in personal transfers",
      unknown: "awaiting classification",
      expense: "in living costs",
    };
    const labels = keys
      .filter((k) => p[k] > 0n)
      .map((k) => {
        const q = quantity(p[k], p.decimals, p.decimals);
        return lang === "zh" ? tr(k) + " " + q : q + " " + descriptions[k];
      });
    const a = quantity(total, p.decimals, p.decimals) + " " + p.symbol;
    fragments.push(
      lang === "zh"
        ? (out ? "转出了 " : "收到了 ") + a + "（" + labels.join("，") + "）。"
        : (out ? "Sent " : "Received ") + a + " (" + labels.join(", ") + ").",
    );
  }
  if (!fragments.length) fragments.push(tr(out ? "nosent" : "noincome"));
  if (stats.conversions)
    fragments.push(
      lang === "zh"
        ? stats.conversions + " 笔兑换单独记账。"
        : stats.conversions +
            (stats.conversions === 1 ? " exchange was" : " exchanges were") +
            " recorded separately.",
    );
  if (stats.fee > 0n)
    fragments.push(
      lang === "zh"
        ? "另付网络费 " + quantity(stats.fee, 18, 18) + " ETH。"
        : "Network fees paid totaled " + quantity(stats.fee, 18, 18) + " ETH.",
    );
  if (incomplete) fragments.push(tr("partialtotals"));
  $("summary-text").textContent = fragments.join(lang === "zh" ? "" : " ");
  $("copy-status").textContent = "";
}
function matches(e) {
  if (filter === "review" && !e.needsReview) return false;
  if (filter === "swap" && !["swap", "wrap"].includes(e.kind)) return false;
  const words = [
    title(e),
    subtitle(e),
    e.raw.hash,
    ...e.counterparties,
    ...e.counterparties.map(displayName),
    ...e.counterparties.map((a) => verifiedName(workspace.chain, a)),
    ...e.changes.map((x) => x.symbol),
    e.memo,
    tr(e.kind),
  ]
    .join(" ")
    .toLocaleLowerCase();
  return words.includes(search.toLocaleLowerCase());
}
function list() {
  visible = current.filter(matches);
  if (!visible.some((x) => x.raw.hash === selected))
    selected = visible[0]?.raw.hash || "";
  focused = visible.find((x) => x.raw.hash === selected);
  let day = "",
    html = "";
  for (const e of visible) {
    const date = e.raw.time.slice(0, 10);
    if (day !== date) {
      day = date;
      html +=
        '<h3 class="date-heading">' +
        esc(
          dateFormat(e.raw.time, {
            weekday: "short",
            month: "short",
            day: "numeric",
          }),
        ) +
        "</h3>";
    }
    const x = primaryAmount(e);
    const second = e.kind === "swap" ? e.outgoing[0] : null;
    html +=
      '<button class="entry" type="button" data-hash="' +
      esc(e.raw.hash) +
      '" aria-current="' +
      (e.raw.hash === selected) +
      '"><span aria-hidden="true" class="icon ' +
      e.kind +
      '">' +
      marks[e.kind] +
      '</span><span class="words"><strong>' +
      esc(title(e)) +
      "</strong><small>" +
      esc(subtitle(e)) +
      '</small></span><span class="number ' +
      (x?.amount > 0n && e.kind === "received" ? "positive" : "") +
      '">' +
      (x
        ? amountMarkup(x)
        : tr(
            e.kind === "approval"
              ? "allowanceonly"
              : e.kind === "failed"
                ? "failed"
                : "other",
          )) +
      (second ? "<small>" + amountMarkup(second) + "</small>" : "") +
      "</span></button>";
  }
  $("rows").innerHTML =
    html ||
    '<div class="empty">' +
      tr(search || filter !== "all" ? "nomatches" : "nothing") +
      (search || filter !== "all"
        ? ' <button class="link-btn" data-showall>' +
          tr("clearfilters") +
          "</button>"
        : "") +
      "</div>";
}
function line(label, value) {
  return "<div><dt>" + esc(label) + "</dt><dd>" + esc(value) + "</dd></div>";
}
const link = (href, label) =>
  '<a href="' +
  esc(href) +
  '" target="_blank" rel="noopener noreferrer">' +
  esc(label) +
  "</a>";
function receipt() {
  const el = $("receipt"),
    e = focused;
  if (!e) {
    el.innerHTML = '<p class="muted">' + tr("select") + "</p>";
    return;
  }
  const r = e.raw,
    x = primaryAmount(e),
    matched = pairByHash.get(r.hash),
    verified = e.verified,
    issued = seeded().issuers?.[r.hash];
  const reason = verified
    ? verified.work === 0n
      ? "stepresult"
      : "combined"
    : e.category === "own"
      ? "skipown"
      : {
          swap: "skipconv",
          wrap: "skipconv",
          received: e.category !== "unknown" ? "knowncredit" : "included",
          sent: "outgoing",
          approval: "skipapprove",
          failed: "skipfail",
          partial: "skippart",
          activity: "skipother",
        }[e.kind];
  const fact = workspace.example
    ? tr("fiction")
    : workspace.archived
      ? tr("captured")
      : tr("loaded");
  const other = e.counterparties.length === 1 ? e.counterparties[0] : null;
  const identity = other && identityCache.get(identityKey(r.chain, other));
  let h =
    '<div class="section-head"><span class="receipt-kicker">' +
    tr("details") +
    '</span><span class="proof-tag">' +
    esc(workspace.example ? tr("sampletag") : networks[r.chain].name) +
    "</span></div><h2>" +
    esc(title(e)) +
    "</h2>";
  if (x)
    h +=
      '<p class="amount ' +
      (e.kind === "received" ? "positive" : "") +
      '">' +
      amountMarkup(x, true) +
      "</p>";
  h +=
    '<p class="muted fine">' +
    esc(
      dateFormat(r.time, {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }),
    ) +
    ' UTC</p><div class="proof-box"><strong>' +
    tr("outcome") +
    "</strong>" +
    esc(tr(matched?.other === e ? "othercredit" : reason)) +
    "</div>";
  if (!workspace.example && r.chain === 1 && e.changes.some(x => x.id === networks[1].usdc))
    h += '<p><a class="inline-link" href="' + esc(balanceURL(e)) + '">' + tr("explainentry") + "</a></p>";
  if (paymentParty(e))
    h +=
      '<div class="receipt-actions"><button type="button" class="inline-link" data-party-history>' +
      esc(tr("partyhistory")) +
      " · " +
      esc(displayName(paymentParty(e))) +
      "</button>";
  if (matched)
    h +=
      '<button type="button" class="inline-link compare-source" data-open-pair="' +
      esc(matched.other.raw.hash) +
      '">' +
      esc(tr("opencompare")) +
      " ›</button>";
  if (paymentParty(e)) h += "</div>";
  if (e.kind === "received" && e.needsReview && !verified)
    h +=
      '<div class="proof-box"><strong>' +
      tr("why") +
      "</strong><p>" +
      tr("verifyhelp") +
      "</p>" +
      (!workspace.example
        ? '<p class="fine">' + tr("disclosure") + "</p>"
        : "") +
      '<button class="action" type="button" data-investigate>' +
      tr("investigate") +
      '</button><p id="investigate-status" role="status" class="status"></p></div>';
  if (verified) {
    h +=
      '<div class="receipt-section"><h3>' +
      tr("signed") +
      "</h3><dl>" +
      line(
        tr("work"),
        quantity(verified.work, verified.asset.decimals) +
          " " +
          verified.asset.symbol,
      ) +
      line(
        tr("reimbursement"),
        quantity(verified.reimbursement, verified.asset.decimals) +
          " " +
          verified.asset.symbol,
      ) +
      '</dl><details id="signature"><summary>' +
      tr("numbers") +
      '</summary><p class="fine muted">' +
      tr(workspace.example ? "sampleproof" : "receiptproof") +
      " · " +
      esc(issued?.name || issued?.displayName || short(verified.signer)) +
      '</p><label class="field"><span>' +
      tr("trymemo") +
      '</span><input id="memo-check" maxlength="280" value="' +
      esc(verified.memo) +
      '"></label><p id="sig-status" class="status">' +
      tr("signatureok") +
      '</p><button type="button" class="link-btn" data-restore>' +
      tr("restore") +
      "</button></details></div>";
  }
  h += '<div class="receipt-section"><h3>' + tr("flow") + "</h3><dl>";
  for (const delta of e.changes)
    h += line(
      tr(delta.amount > 0n ? "inasset" : "outasset"),
      qty(delta, true) + " " + delta.symbol,
    );
  if (!e.changes.length) h += line(tr("type"), tr("nochanges"));
  h +=
    line(
      tr("fee"),
      r.from !== e.owner
        ? tr("nofee")
        : r.fee === null
          ? tr("unknownfee")
          : quantity(e.fee, 18, 18) + " ETH",
    ) + "</dl></div>";
  if (["received", "sent"].includes(e.kind) && !issued) {
    const c = e.category || "unknown";
    h +=
      '<details id="edit-note" class="receipt-section"><summary>' +
      tr(e.memo || c !== "unknown" ? "editdone" : "edit") +
      '</summary><form id="note-form"><label class="field"><span>' +
      tr("category") +
      '</span><select id="note-category">' +
      categories
        .filter((k) =>
          e.kind === "received"
            ? k !== "expense"
            : !["work", "reimbursement"].includes(k),
        )
        .map(
          (k) =>
            '<option value="' +
            k +
            '" ' +
            (c === k ? "selected" : "") +
            ">" +
            tr(k) +
            "</option>",
        )
        .join("") +
      '</select></label><label class="field"><span>' +
      tr("memo") +
      '</span><input maxlength="160" id="note-input" value="' +
      esc(e.memo) +
      '"></label><div class="notes-actions"><button class="action">' +
      tr("save") +
      "</button>" +
      (Object.hasOwn(notes, noteKey(workspace, r.hash))
        ? '<button type="button" class="link-btn" data-clear>' +
          tr("clear") +
          "</button>"
        : "") +
      '</div><p class="fine muted">' +
      tr("local") +
      "</p></form></details>";
  }
  h +=
    '<details class="receipt-section" id="chain-proof"><summary>' +
    tr("evidence") +
    "</summary><dl>" +
    line(tr("source"), fact) +
    line(tr("walletview"), short(workspace.wallet));
  if (other)
    h +=
      "<div><dt>" +
      tr("otherparty") +
      '</dt><dd id="party-value">' +
      esc(other) +
      "</dd></div>";
  if (e.approval) h += line(tr("approvalspender"), short(e.approval.spender));
  if (!workspace.example) h += line(tr("block"), String(r.block));
  for (const pool of e.pools)
    h += line(
      "Uniswap v" + pool.version + " · " + tr("verifiedpool"),
      short(pool.pool) +
        (pool.fee !== null ? " · " + pool.fee / 10000 + "%" : ""),
    );
  h += line(tr("rawlogs"), String(r.logs.length)) + "</dl>";
  if (!workspace.example && e.kind === "swap")
    for (const pool of e.pools)
      h +=
        '<div class="factory-check"><button type="button" class="action" data-factory="' +
        esc(pool.pool) +
        '">' +
        tr("checkfactory") +
        '</button><p class="status" role="status"></p></div>';
  if (!workspace.example)
    h +=
      '<p class="proofline">' +
      link(networks[r.chain].explorer + "/tx/" + r.hash, tr("explorer")) +
      '</p><p class="fine token-line">' +
      esc(r.hash) +
      "</p>";
  if (!workspace.example && other)
    h +=
      '<button type="button" class="link-btn" data-check-ens>' +
      tr("findname") +
      '</button><p id="ens-status" class="status">' +
      (identity?.name ? esc(identity.name + " · " + tr("ensgood")) : "") +
      "</p>";
  if (!workspace.example)
    h +=
      '<button type="button" class="action" data-recheck>' +
      tr("tryagain") +
      '</button><p id="recheck-status" class="status"></p>';
  h +=
    '</details><button type="button" class="link-btn mobile-close" data-list>↑ ' +
    tr("goactivity") +
    "</button>";
  el.innerHTML = h;
}
function render() {
  translators();
  allEntries = journalRows(seeded(), notes);
  depositPairs = similarDeposits(allEntries);
  pairByHash = new Map();
  for (const pair of depositPairs) {
    if (!pairByHash.has(pair.actual.raw.hash))
      pairByHash.set(pair.actual.raw.hash, pair);
    pairByHash.set(pair.other.raw.hash, pair);
  }
  abbreviated = addressAbbreviations(allEntries);
  current = allEntries.filter(
    (x) => period === "all" || x.raw.time.startsWith(period),
  );
  const outflows = usdcOutflows();
  $("explain-usdc").href = outflows.length > 1 ? "#journal-answer" : balanceURL(outflows[0]);
  const debit = current.length === 1 && outflows.length === 1 ? outflows[0] : null;
  $("debit-focus").hidden = !debit;
  $("explain-usdc").hidden = Boolean(debit);
  if (debit) {
    const change = debit.outgoing.find(x => x.id === networks[1].usdc);
    $("debit-amount").textContent = "−" + quantity(change.amount, 6);
    const url = new URL(balanceURL(debit));
    url.searchParams.set("check", "1");
    $("debit-focus").href = url.href;
  }
  const senders = current
    .filter((e) => e.kind === "received")
    .map(paymentParty)
    .filter(Boolean);
  const payer = senders.find(aliasFor) || senders[0];
  $("question").placeholder = payer
    ? lang === "zh"
      ? displayName(payer) + " 给我转了多少？"
      : "How much did " + displayName(payer) + " send me?"
    : tr("askreceived");
  overview();
  list();
  receipt();
  showAnswer();
  inspector.updateHighlights();
}
function usdcOutflows() {
  return !workspace.example && workspace.chain === 1 ?
    current.filter(e => e.outgoing.some(x => x.id === networks[1].usdc)) : [];
}
function balanceURL(entry) {
  const url = new URL("./balance.html", location.href);
  url.searchParams.set("lang", lang);
  if (!workspace.example && workspace.chain === 1) {
    url.searchParams.set("wallet", workspace.wallet);
    if (entry) url.searchParams.set("tx", entry.raw.hash);
  }
  return url.href;
}
function showAnswer() {
  const parent = $("journal-answer");
  parent.hidden = !asked;
  if (!asked) return;
  if (/usdc/i.test(asked) && /为什么.*[少减变降]|[少减变降].*(怎么|原因)|why.*(drop|less|decreas|fall|chang|down)|where.*(go|went)/i.test(asked)) {
    const rows = usdcOutflows();
    $("answer-text").textContent = rows.length ?
      (lang === "zh" ? "选择要核对的转出，比较成交前后的余额。" : "Choose an outgoing transaction to compare its opening and closing balances.") :
      (lang === "zh" ? "打开余额对账，输入钱包和交易哈希，或选一笔真实交易。" : "Open a balance check with a wallet and transaction hash, or use the public example.");
    const sources = $("answer-sources");
    sources.replaceChildren();
    for (const entry of rows.length ? rows : [null]) {
      const a = document.createElement("a");
      a.className = "inline-link";
      a.href = balanceURL(entry);
      const movement = entry?.outgoing.find(x => x.id === networks[1].usdc);
      a.textContent = entry ? entry.raw.time.slice(0, 10) + " · −" + quantity(movement.amount, 6) +
        " USDC · " + short(entry.raw.hash) + " ↗" : tr("usdcwhy");
      sources.append(a);
    }
    $("answer-investigation").hidden = true;
    return;
  }
  const reply = answerQuestion(
    asked,
    current,
    lang,
    displayName,
    allEntries,
    (address) => [
      abbreviated.get(address),
      verifiedName(workspace.chain, address),
      workspace.example && example.labels[address],
    ],
  );
  $("answer-text").textContent = reply.text;
  const sources = $("answer-sources");
  sources.replaceChildren();
  for (const hash of reply.hashes) {
    const entry = current.find((e) => e.raw.hash === hash);
    if (!entry) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "inline-link";
    button.dataset.source = hash;
    button.textContent =
      title(entry) + " · " + entry.raw.time.slice(0, 10) + " ↗";
    sources.append(button);
  }
  $("answer-investigation").hidden = !reply.pending;
  $("ask-investigate").dataset.hash = reply.pending;
  $("ask-disclosure").hidden = workspace.example;
  $("ask-disclosure").textContent = workspace.example ? "" : tr("disclosure");
}
function submitQuestion(value) {
  const question = value.trim().slice(0, 240);
  if (!question) return;
  asked = question;
  $("question").value = question;
  $("ask-progress").textContent = "";
  showAnswer();
}
$("question-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  submitQuestion($("question").value);
});
$("explain-usdc").addEventListener("click", event => {
  if ($("explain-usdc").getAttribute("href") !== "#journal-answer") return;
  event.preventDefault();
  $("statement-note").open = true;
  submitQuestion(tr("usdcwhy"));
  $("answer-sources").querySelector("a")?.focus();
});
$("sample-question").addEventListener("click", () =>
  submitQuestion($("sample-question").textContent),
);
function openEntry(hash) {
  const entry = allEntries.find((e) => e.raw.hash === hash);
  if (!entry) return;
  if (period !== "all" && !entry.raw.time.startsWith(period))
    period = entry.raw.time.slice(0, 7);
  selected = hash;
  filter = "all";
  search = "";
  $("search").value = "";
  render();
  showReceipt();
  if (!mobile.matches) $("receipt").scrollIntoView({ block: "nearest" });
}
$("answer-sources").addEventListener("click", (ev) => {
  const target = ev.target.closest("[data-source]");
  if (target) openEntry(target.dataset.source);
});
async function findReceipt(entry, button, output, fromQuestion = false) {
  const active = workspace,
    key = noteKey(active, entry.raw.hash);
  if (dealingWith === key) return;
  dealingWith = key;
  button.disabled = true;
  try {
    const result = await investigate(entry, {
      exampleIssuer: active.example ? example.discoverable : undefined,
      onStep: (step) => {
        if (workspace === active) output.textContent = tr(step + "step");
      },
    });
    if (workspace !== active) return;
    proofs[key] = result;
    write("proofs", proofs);
    if (!fromQuestion && focused?.raw.hash === entry.raw.hash) {
      filter = "all";
      selected = entry.raw.hash;
    }
    render();
    toast(tr("investigated"));
  } catch (err) {
    if (workspace === active)
      output.textContent = tr(
        [
          "noidentity",
          "noadvice",
          "mismatch",
          "issuer",
          "nodirectory",
        ].includes(err.message)
          ? err.message
          : "neterror",
      );
  } finally {
    if (dealingWith === key) dealingWith = "";
    button.disabled = false;
  }
}
$("ask-investigate").addEventListener("click", () => {
  const button = $("ask-investigate"),
    entry = current.find((e) => e.raw.hash === button.dataset.hash);
  if (entry) findReceipt(entry, button, $("ask-progress"), true);
});
const mobile = matchMedia("(max-width:720px)");
function showReceipt() {
  if (mobile.matches) {
    const sheet = $("mobile-sheet");
    sheet.append($("receipt"));
    if (!sheet.open) sheet.showModal();
    sheet.scrollTop = 0;
  }
}
$("mobile-sheet").addEventListener("close", () => {
  $("receipt-anchor").before($("receipt"));
});
$("close-receipt").addEventListener("click", () => $("mobile-sheet").close());
mobile.addEventListener("change", () => {
  if (!mobile.matches && $("mobile-sheet").open) $("mobile-sheet").close();
});
$("review-next").addEventListener("click", () => {
  const target = current.find((e) => e.needsReview && e.kind === "received");
  if (!target) return;
  filter = "all";
  search = "";
  $("search").value = "";
  selected = target.raw.hash;
  render();
  showReceipt();
  const b = $("receipt").querySelector("[data-investigate]");
  b?.focus();
  if (!mobile.matches) b?.scrollIntoView({ block: "nearest" });
});
$("reset-example").addEventListener("click", () => {
  if (!workspace.example) return;
  for (const address of abbreviated.keys()) delete aliases[aliasKey(address)];
  write("aliases", aliases);
  for (const raw of workspace.records) {
    const k = noteKey(workspace, raw.hash);
    delete notes[k];
    delete proofs[k];
  }
  write("notes", notes);
  write("proofs", proofs);
  activate(sample);
  toast(tr("reset"));
});
for (const b of document.querySelectorAll("[data-side]"))
  b.addEventListener("click", () => {
    side = b.dataset.side;
    selectedAsset = "";
    translators();
    overview();
  });
$("copy-summary").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("summary-text").textContent);
    $("copy-status").textContent = tr("copied");
  } catch {
    $("copy-status").textContent = tr("selectcopy");
  }
});
function clearMatches() {
  $("match-list").replaceChildren();
  status("match-status", "");
}
$("open-match").addEventListener("click", () => {
  $("match-form").reset();
  clearMatches();
  $("match-dialog").showModal();
  $("match-input").focus();
});
$("close-match").addEventListener("click", () => $("match-dialog").close());
$("match-input").addEventListener("input", clearMatches);
$("match-direction").addEventListener("change", clearMatches);
$("use-example").addEventListener("click", () => {
  $("match-direction").value = "received";
  $("match-input").value =
    lang === "zh"
      ? "火车票报销 · 80 USDC · 2026-12-03"
      : "Train fare reimbursement · 80 USDC · 2026-12-03";
  clearMatches();
});
$("match-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  clearMatches();
  try {
    const entries = matchReference(
      $("match-input").value,
      journalRows(seeded(), notes),
      $("match-direction").value,
    );
    status(
      "match-status",
      tr(
        entries.length === 1
          ? "matchone"
          : entries.length
            ? "matchmany"
            : "matchnone",
      ),
    );
    for (const e of entries) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.match = e.raw.hash;
      button.textContent =
        title(e) + " · " + e.raw.time.slice(0, 10) + " · " + short(e.raw.hash);
      $("match-list").append(button);
    }
  } catch (e) {
    status(
      "match-status",
      tr(e.message === "onereference" ? "onereference" : "singleamount"),
      true,
    );
  }
});
$("match-list").addEventListener("click", (ev) => {
  const target = ev.target.closest("[data-match]");
  if (!target) return;
  const excerpt = $("match-input").value.trim().slice(0, 160),
    entry = workspace.records.find((r) => r.hash === target.dataset.match);
  if (!entry) return;
  $("match-dialog").close();
  period = entry.time.slice(0, 7);
  selected = entry.hash;
  filter = "all";
  search = "";
  $("search").value = "";
  render();
  showReceipt();
  if ($("edit-note") && !focused.memo) {
    $("edit-note").open = true;
    $("note-input").value = excerpt;
    toast(tr("matchnote"));
  }
  if (!mobile.matches) $("receipt").scrollIntoView({ block: "nearest" });
});
$("match-dialog").addEventListener("close", () => {
  $("match-input").value = "";
  clearMatches();
});

$("rows").addEventListener("click", (ev) => {
  if (ev.target.closest("[data-showall]")) {
    filter = "all";
    search = "";
    $("search").value = "";
    render();
    return;
  }
  const row = ev.target.closest("[data-hash]");
  if (!row) return;
  selected = row.dataset.hash;
  list();
  receipt();
  showReceipt();
});
$("search").addEventListener("input", (e) => {
  search = e.target.value.trim();
  list();
  receipt();
});
for (const b of document.querySelectorAll("[data-filter]"))
  b.addEventListener("click", () => {
    filter = b.dataset.filter;
    render();
  });
$("workspace").addEventListener("change", (e) => {
  const w = [...builtins, ...imports].find((w) => w.id === e.target.value);
  if (w) {
    activate(w);
    enrichNames(w);
  }
});
$("asset").addEventListener("change", (e) => {
  selectedAsset = e.target.value;
  overview();
});
$("period").addEventListener("change", (e) => {
  period = e.target.value;
  render();
});
$("language").addEventListener("click", () => {
  lang = lang === "zh" ? "en" : "zh";
  write("language", lang);
  relocate();
  render();
  setImportMode(mode);
});
$("example-mainnet").addEventListener("click", () => {
  activate(real);
  window.scrollTo(0, 0);
});
$("receipt").addEventListener("input", (ev) => {
  if (ev.target.id !== "memo-check" || !focused) return;
  const issuer = seeded().issuers?.[focused.raw.hash];
  const ok =
    issuer &&
    checkAdvice(focused, issuer.advice, issuer.signer, ev.target.value);
  status("sig-status", tr(ok ? "signatureok" : "signaturebad"), !ok);
});
$("receipt").addEventListener("submit", (ev) => {
  if (ev.target.id !== "note-form" || !focused) return;
  ev.preventDefault();
  const k = noteKey(workspace, focused.raw.hash);
  notes[k] = {
    category: $("note-category").value,
    memo: $("note-input").value.trim().slice(0, 160),
  };
  const saved = write("notes", notes);
  render();
  if (!focused && $("mobile-sheet").open) $("mobile-sheet").close();
  toast(
    saved
      ? tr("saved")
      : lang === "zh"
        ? "已暂存至本次会话。"
        : "Saved for this session.",
  );
});
$("receipt").addEventListener("click", async (ev) => {
  const b = ev.target.closest("button");
  if (!b || !focused) return;
  if (b.dataset.factory) {
    const entry = focused,
      pool = entry.pools.find((p) => p.pool === b.dataset.factory);
    if (!pool) return;
    const output = b.nextElementSibling;
    b.disabled = true;
    output.textContent = tr("readingfactory");
    try {
      const proof = await verifyPoolAtTrade(entry.raw, pool);
      if (!b.isConnected || focused?.raw.hash !== entry.raw.hash) return;
      const url = networks[entry.raw.chain].explorer;
      output.innerHTML =
        esc(tr("poolconfirmed")) +
        " " +
        link(url + "/block/" + proof.block, "#" + proof.block) +
        "<br>" +
        link(url + "/address/" + proof.factory, tr("factory")) +
        " → " +
        link(url + "/address/" + proof.pool, proof.pool);
    } catch (error) {
      if (b.isConnected)
        output.textContent =
          error.message === "inconsistent"
            ? tr("poolmismatch")
            : tr("factoryoffline");
    } finally {
      b.disabled = false;
    }
    return;
  }
  if (b.hasAttribute("data-party-history")) {
    inspector.openContact(paymentParty(focused));
    return;
  }
  if (b.dataset.openPair) {
    inspector.openPair(b.dataset.openPair);
    return;
  }
  if (b.hasAttribute("data-list")) {
    $("activity-title").setAttribute("tabindex", "-1");
    $("activity-title").focus();
    return;
  }
  if (b.hasAttribute("data-clear")) {
    delete notes[noteKey(workspace, focused.raw.hash)];
    write("notes", notes);
    render();
    toast(tr("reset"));
    return;
  }
  if (b.hasAttribute("data-restore")) {
    $("memo-check").value = focused.verified.memo;
    status("sig-status", tr("signatureok"));
    return;
  }
  if (b.hasAttribute("data-investigate")) {
    await findReceipt(focused, b, $("investigate-status"));
    return;
  }
  if (b.hasAttribute("data-check-ens")) {
    const active = workspace,
      entry = focused,
      a = entry.counterparties[0];
    if (!a) return;
    const output = $("ens-status");
    b.disabled = true;
    output.textContent = tr("enschecking");
    try {
      const info = await addressIdentity(entry.raw.chain, a);
      if (workspace !== active || focused?.raw.hash !== entry.raw.hash) return;
      output.textContent = info.name
        ? info.name + " · " + tr("ensgood")
        : tr("ensnone");
      if (info.name) {
        list();
        $("receipt").querySelector("h2").textContent = title(entry);
        if ($("party-value")) $("party-value").textContent = a;
        inspector.updateHighlights();
        showAnswer();
      }
    } catch {
      output.textContent = tr("neterror");
    } finally {
      b.disabled = false;
    }
    return;
  }
  if (b.hasAttribute("data-recheck")) {
    const active = workspace,
      hash = focused.raw.hash,
      output = $("recheck-status");
    b.disabled = true;
    output.textContent = tr("loading");
    try {
      const tx = await loadTransaction(active.chain, hash);
      if (workspace !== active || focused?.raw.hash !== hash) return;
      active.records = active.records.map((r) => (r.hash === hash ? tx : r));
      if (active.id !== "deposits") active.archived = false;
      if (imports.includes(active)) write("imports", imports);
      render();
      $("chain-proof").open = true;
      status("recheck-status", tr("fresh"));
    } catch (e) {
      output.textContent = errorText(e);
    } finally {
      b.disabled = false;
    }
  }
});
function errorText(e) {
  return tr(
    [
      "hash",
      "address",
      "name",
      "unresolved",
      "missing",
      "pending",
      "busy",
      "inconsistent",
      "large",
      "unrelated",
      "none",
    ].includes(e.message)
      ? e.message
      : "neterror",
  );
}
let previewRun = 0,
  namePreview = null;
function resetPreview() {
  previewRun++;
  namePreview = null;
  $("name-result").hidden = true;
  $("name-result").textContent = "";
  $("verify-name").disabled = false;
  $("discover-journal").hidden = true;
  $("discover-journal").disabled = false;
  $("journal-result").hidden = true;
  $("journal-result").textContent = "";
  $("verify-name").hidden =
    mode !== "wallet" ||
    !$("lookup").value.trim().toLowerCase().endsWith(".eth");
}
function setImportMode(value) {
  mode = value;
  for (const b of document.querySelectorAll("[data-mode]"))
    b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
  $("lookup-label").textContent = tr(mode === "tx" ? "hashlabel" : "addrlabel");
  $("lookup").placeholder = mode === "tx" ? "0x…" : "0x… / name.eth";
  $("viewpoint-field").hidden = mode !== "tx";
  $("import-hint").textContent = tr(mode === "tx" ? "txhint" : "wallethint");
  resetPreview();
}
function endLookup() {
  importRun++;
  abort?.abort();
  abort = null;
  $("go").disabled = false;
}
function openImport() {
  endLookup();
  if (historyController) {
    historyController.abort();
    historyController = null;
    translators();
    status("history-status", "");
  }
  $("import-form").reset();
  status("lookup-status", "");
  setImportMode("wallet");
  $("import-dialog").showModal();
  $("lookup").focus();
}
$("open-import").addEventListener("click", openImport);
$("lookup").addEventListener("input", () => {
  endLookup();
  resetPreview();
  status("lookup-status", "");
});
$("viewpoint").addEventListener("input", () => {
  endLookup();
  status("lookup-status", "");
});
$("verify-name").addEventListener("click", async () => {
  resetPreview();
  const run = ++previewRun,
    input = $("lookup").value.trim(),
    chain = Number($("chain").value);
  $("verify-name").disabled = true;
  $("name-result").hidden = false;
  status("name-result", tr("resolving"));
  try {
    const info = await ensIdentity(input, chain);
    if (run !== previewRun) return;
    namePreview = { input, info };
    $("discover-journal").hidden = false;
    $("journal-result").hidden = true;
    status(
      "name-result",
      info.name +
        " → " +
        info.address +
        " · " +
        networks[chain].name +
        " · " +
        tr("block") +
        " " +
        info.block,
    );
  } catch (e) {
    if (run === previewRun) status("name-result", errorText(e), true);
  } finally {
    if (run === previewRun) $("verify-name").disabled = false;
  }
});
$("discover-journal").addEventListener("click", async () => {
  const current = namePreview;
  if (!current) return;
  const run = ++previewRun,
    button = $("discover-journal"),
    result = $("journal-result");
  button.disabled = true;
  result.hidden = false;
  status("journal-result", tr("discoveringjournal"));
  try {
    const found = await discoverJournal(current.info.name, current.info.chain);
    if (run !== previewRun) return;
    if (found.address !== current.info.address) throw Error("mismatch");
    result.innerHTML =
      link(found.journal, tr("openjournal")) +
      " · " +
      link(found.card, tr("servicecard")) +
      (found.balanceAction ? " · " + link(found.balanceAction.web + "?lang=" + lang +
        "&agent=" + encodeURIComponent(found.name) + "&directory=" + found.chain, tr("usdcwhy")) : "") +
      " · " +
      esc(networks[current.info.chain].name) +
      " · " +
      esc(tr("block")) +
      " " +
      esc(found.block);
  } catch (error) {
    if (run === previewRun)
      status(
        "journal-result",
        ["nodirectory", "noadvice", "unresolved"].includes(error.message)
          ? tr("journalnotfound")
          : ["mismatch", "issuer"].includes(error.message)
            ? tr("journalchanged")
            : errorText(error),
        true,
      );
  } finally {
    if (run === previewRun) button.disabled = false;
  }
});
$("cancel-import").addEventListener("click", () => $("import-dialog").close());
$("import-dialog").addEventListener("close", () => {
  endLookup();
  resetPreview();
});
$("chain").addEventListener("change", () => {
  endLookup();
  status("lookup-status", "");
  setImportMode(mode);
});
for (const b of document.querySelectorAll("[data-mode]"))
  b.addEventListener("click", () => {
    endLookup();
    status("lookup-status", "");
    setImportMode(b.dataset.mode);
    $("lookup").focus();
  });
$("import-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  endLookup();
  const run = importRun;
  abort = new AbortController();
  const sig = abort.signal;
  const chain = Number($("chain").value),
    input = $("lookup").value.trim(),
    which = mode;
  $("go").disabled = true;
  status("lookup-status", tr("loading"));
  try {
    let wallet,
      name = "",
      records = [],
      pageState = {},
      id;
    if (which === "tx") {
      if (!validHash(input)) throw Error("hash");
      const viewpoint = $("viewpoint").value.trim();
      wallet = viewpoint ? addressInput(viewpoint) : "";
      if (viewpoint && !wallet) throw Error("address");
      const tx = await loadTransaction(chain, input, sig);
      wallet = wallet || tx.from;
      if (!describe(tx, wallet).relevant) throw Error("unrelated");
      records = [tx];
      id = "tx-" + chain + "-" + tx.hash + "-" + wallet;
    } else {
      wallet = addressInput(input);
      if (!wallet) {
        if (!input.toLowerCase().endsWith(".eth")) throw Error("address");
        const resolution =
          namePreview?.input === input && namePreview.info.chain === chain
            ? namePreview.info
            : await ensIdentity(input, chain);
        wallet = resolution.address;
        name = resolution.name;
      }
      if (run !== importRun) return;
      id = "wallet-" + chain + "-" + wallet;
      const previous = imports.find((w) => w.id === id);
      pageState = await readWalletPage({
        chain,
        wallet,
        previous,
        refresh: true,
        signal: sig,
        onProgress: (done, total) => {
          if (run === importRun)
            status("lookup-status", tr("loading") + " " + done + "/" + total);
        },
      });
      records = pageState.records;
    }
    if (run !== importRun) return;
    const w = { id, chain, wallet, name, records, mode: which, ...pageState };
    imports = [w, ...imports.filter((x) => x.id !== id)].slice(0, 4);
    const persisted = write("imports", imports);
    const entryUrl = new URL(location.href).searchParams;
    const reopenReview =
      entryUrl.get("review") === "1" &&
      entryUrl.get("view")?.toLowerCase() === id;
    $("import-dialog").close();
    activate(w);
    enrichNames(w);
    window.scrollTo(0, 0);
    if (reopenReview) inspector.openReview();
    if (!persisted) toast(tr("sessiononly"));
    else if (w.partial) toast(tr("partialload"));
  } catch (e) {
    if (run === importRun) status("lookup-status", errorText(e), true);
  } finally {
    if (run === importRun) $("go").disabled = false;
  }
});
async function extendWallet(refresh) {
  if (historyController || workspace.mode !== "wallet") return;
  const active = workspace,
    controller = new AbortController();
  historyController = controller;
  translators();
  status("history-status", tr("loading"));
  try {
    const updated = await readWalletPage({
      chain: active.chain,
      wallet: active.wallet,
      previous: active,
      refresh,
      signal: controller.signal,
      onProgress: (done, total) => {
        if (historyController === controller)
          status("history-status", tr("loading") + " " + done + "/" + total);
      },
    });
    if (workspace !== active || historyController !== controller) return;
    const prior = new Set(active.records.map((r) => r.hash)),
      added = updated.records.filter((r) => !prior.has(r.hash)).length;
    Object.assign(active, updated);
    const saved = write("imports", imports);
    if (added && !refresh) period = "all";
    render();
    const count = active.records.length;
    const result = added
      ? lang === "zh"
        ? "新增 " + added + " 笔，已载入 " + count + " 笔。"
        : "Added " + added + " · " + count + " loaded."
      : tr("uptodate");
    status(
      "history-status",
      [
        result,
        active.partial
          ? tr("partialload")
          : !active.more
            ? tr("historyend")
            : "",
        !saved ? tr("sessiononly") : "",
      ]
        .filter(Boolean)
        .join(" "),
    );
    enrichNames(active);
  } catch (e) {
    if (historyController === controller)
      status("history-status", errorText(e), true);
  } finally {
    if (historyController === controller) {
      historyController = null;
      translators();
    }
  }
}
$("load-older").addEventListener("click", () => extendWallet(false));
$("refresh-wallet").addEventListener("click", () => extendWallet(true));
render();
// Share only public chain identifiers. Local notes and issuer documents stay in this browser.
const shared = query.get("view") || "",
  txView = /^tx-(1|11155111)-(0x[0-9a-f]{64})-(0x[0-9a-f]{40})$/i.exec(shared);
const walletView = /^wallet-(1|11155111)-(0x[0-9a-f]{40})$/i.exec(shared);
const agentName = query.get("agent") || "";
const reviewRequested = query.get("review") === "1";
if (
  location.protocol !== "file:" &&
  workspace === sample &&
  (txView || walletView)
) {
  const match = txView || walletView;
  openImport();
  $("chain").value = match[1];
  setImportMode(txView ? "tx" : "wallet");
  $("lookup").value = match[2];
  if (txView) $("viewpoint").value = match[3];
  $("import-form").requestSubmit();
} else if (
  agentName.length <= 255 &&
  agentName.toLowerCase().endsWith(".eth")
) {
  openImport();
  $("chain").value = query.get("chain") === "11155111" ? "11155111" : "1";
  $("lookup").value = agentName;
  resetPreview();
} else if (workspace.mode) {
  enrichNames(workspace);
  if (reviewRequested) inspector.openReview();
} else if (workspace.example && query.get("ask") === "deposit") {
  $("statement-note").open = true;
  submitQuestion(tr("askdeposit"));
} else if (reviewRequested && !workspace.example) {
  inspector.openReview();
} else if (
  workspace.id === "deposits" &&
  query.get("compare") === "1" &&
  depositPairs[0]
) {
  inspector.openPair(depositPairs[0].other.raw.hash);
} else if (workspace.id === "real" && query.get("proof") === "pool") {
  showReceipt();
  $("chain-proof").open = true;
  $("chain-proof").scrollIntoView({ block: "center" });
}
