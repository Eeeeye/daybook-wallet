import { quantity } from "./ledger.mjs";
import { paymentsMatching, readReference, withinReference } from "./match.mjs";
import { statement } from "./statement.mjs";

// A small example-based intent classifier selects read-only accounting tools.
// Question text stays in the browser. Monetary facts always come from journal rows.
const examples = {
  work: [
    "how much did I earn",
    "was this deposit salary",
    "what was my work income",
    "how much came from my job",
    "what did I actually make",
    "pay for my freelance work",
    "is this a paycheck",
    "where are my earnings",
    "多少钱是工资",
    "我赚了多少钱",
    "这个月的工作收入",
    "这笔是工资吗",
    "打工挣了多少",
    "哪些是劳动所得",
    "收到多少薪水",
  ],
  reimbursement: [
    "which transfers were reimbursements",
    "how much was reimbursed",
    "who paid me back for expenses",
    "where is my travel refund",
    "show my expense repayments",
    "how much did I get back",
    "我报销了多少",
    "哪些是报销款",
    "车费退回来了吗",
    "我的差旅报销",
    "垫的钱还给我了吗",
    "收到多少报销",
  ],
  spent: [
    "how much did I spend",
    "which payments went out",
    "what did I spend money on",
    "where did my money go",
    "how much did I send",
    "show outgoing payments",
    "我的钱花在哪了",
    "我转出了多少",
    "这个月花了多少钱",
    "有哪些支出",
    "花掉多少",
    "给别人付了多少",
  ],
  fee: [
    "how much did I pay in gas",
    "what were the network fees",
    "what did gas cost",
    "how much ether went on fees",
    "transaction fees paid by this wallet",
    "网络费花了多少",
    "手续费是多少",
    "我付了多少 gas",
    "交易的矿工费",
    "查一下燃气费",
  ],
  swap: [
    "why is my swap missing from income",
    "what did I swap",
    "which tokens did I exchange",
    "show conversions",
    "why wasn't my swap counted",
    "did exchanging tokens increase my income",
    "换币为什么没算收入",
    "看我的兑换记录",
    "我换了哪些币",
    "兑换算收入吗",
    "为什么这笔换币没计入",
    "换币收到的钱算吗",
  ],
  review: [
    "which deposits still need checking",
    "what is this incoming payment for",
    "where did this deposit come from",
    "which payments are unexplained",
    "unknown transfers",
    "unclassified payments still to identify",
    "which receipts are missing",
    "anything left to review",
    "which transfer needs a receipt",
    "what is this deposit",
    "哪些来款还没弄清楚",
    "这笔转账是什么",
    "哪笔钱需要核对",
    "收到的钱是什么用途",
    "有哪些来款没分类",
    "我还有什么款要查",
    "这笔钱是哪来的",
  ],
};
const ignore = new Set(
  "a an the which did do i me my is was this what how much these have were for of in it from actually went on just has been are that".split(
    " ",
  ),
);
function features(input) {
  const text = input
    .normalize("NFKC")
    .toLowerCase()
    .replace(
      /0x[0-9a-f]{8,}|\b\d+(?:\.\d+)?\s*(?:usdc|usdt|weth|wbtc|eth)?\b/gi,
      " ",
    );
  const keys = new Set();
  for (const [word] of text.matchAll(/[a-z]+|[\p{Script=Han}]+/gu)) {
    if (ignore.has(word)) continue;
    if (/^[a-z]+$/.test(word)) {
      keys.add("w/" + word);
      const padded = "^" + word + "$";
      for (let i = 0; i + 2 < padded.length; i++)
        keys.add("e/" + padded.slice(i, i + 3));
    } else {
      for (const size of [2, 3])
        for (let i = 0; i + size <= word.length; i++)
          keys.add("z/" + word.slice(i, i + size));
    }
  }
  return keys;
}
const lessons = Object.entries(examples).flatMap(([label, phrases]) =>
  phrases.map((phrase) => ({ label, keys: features(phrase) })),
);
const frequency = new Map();
for (const { keys } of lessons)
  for (const k of keys) frequency.set(k, (frequency.get(k) || 0) + 1);
const weight = (k) =>
  Math.log((lessons.length + 1) / (1 + (frequency.get(k) || 0))) + 1;
const length = (keys) =>
  Math.sqrt([...keys].reduce((s, k) => s + weight(k) ** 2, 0));
for (const row of lessons) row.length = length(row.keys);
export function intent(input) {
  const keys = features(input),
    size = length(keys);
  if (!size) return "";
  const scores = new Map();
  for (const row of lessons) {
    let shared = 0;
    for (const k of keys) if (row.keys.has(k)) shared += weight(k) ** 2;
    const score = shared / (size * row.length);
    if (score > (scores.get(row.label) || 0)) scores.set(row.label, score);
  }
  const ranked = [...scores].sort((a, b) => b[1] - a[1]);
  return ranked[0]?.[1] >= 0.23 && ranked[0][1] - (ranked[1]?.[1] || 0) >= 0.035
    ? ranked[0][0]
    : "";
}
const money = (n, asset) =>
  quantity(n, asset.decimals, asset.decimals) + " " + asset.symbol;
export function answerQuestion(input, rows, lang) {
  const zh = lang === "zh",
    t = (en, cn) => (zh ? cn : en);
  const answer = (text, evidence = [], pending = null) => ({
    text,
    hashes: evidence.map((e) => e.raw.hash),
    pending: pending?.raw.hash || "",
  });
  const amountSpecified =
    /(?:\d[\d.,]*\s*(?:USDC|USDT|ETH|WETH|WBTC)|(?:USDC|USDT|ETH|WETH|WBTC)\s*\d)/i.test(
      input,
    );
  const label =
    intent(input) ||
    (amountSpecified && /(?:what was|这笔|那笔|什么用途|哪来)/i.test(input)
      ? "review"
      : "");
  if (!label)
    return answer(
      t(
        "I can look up work income, reimbursements, spending, fees, swaps and unresolved deposits. What would you like to check?",
        "可以查工作收入、报销、支出、网络费、兑换和待核对来款。你想查哪一项？",
      ),
    );
  let ref;
  if (amountSpecified) {
    try {
      ref = readReference(input);
    } catch {
      return answer(
        t(
          "Give me one exact amount and token to match.",
          "可以用一个准确金额和币种来核对。",
        ),
      );
    }
    if (label === "fee") {
      const fees = rows.filter(
        (e) =>
          ref.symbol === "ETH" && e.fee === ref.n && withinReference(e, ref),
      );
      return answer(
        fees.length
          ? t(
              "These receipts show that exact network fee paid by this wallet.",
              "这些回执记载了本钱包支付的这笔网络费。",
            )
          : t(
              "No recorded fee in this selection matches that amount.",
              "所选记录里没有与该金额吻合的网络费。",
            ),
        fees,
      );
    }
    if (label === "swap") {
      const exchanges = rows.filter(
        (e) =>
          ["swap", "wrap"].includes(e.kind) &&
          withinReference(e, ref) &&
          e.changes.some(
            (x) =>
              x.symbol === ref.symbol &&
              (x.amount < 0n ? -x.amount : x.amount) === ref.n,
          ),
      );
      return answer(
        exchanges.length
          ? t(
              "This amount appears in a conversion. Its proceeds add zero to incoming payments.",
              "该金额出现在兑换明细中。兑换所得计入收款的金额为零。",
            )
          : t(
              "No recorded conversion in this selection matches those units.",
              "所选记录里没有与该金额和币种吻合的兑换。",
            ),
        exchanges,
      );
    }
  }
  if (
    amountSpecified &&
    ["work", "reimbursement", "review", "spent"].includes(label)
  ) {
    const matched = paymentsMatching(
      ref,
      rows,
      label === "spent" ? "sent" : "received",
    );
    if (matched.length === 0)
      return answer(
        t(
          "No payment in the selected period matches that amount and token.",
          "所选时段里没有吻合该金额和币种的收付款。",
        ),
      );
    if (matched.length > 1)
      return answer(
        t(
          "Several payments match. Open the receipts or add a UTC date to narrow it down.",
          "有多笔吻合。可以打开收据，或补充 UTC 日期缩小范围。",
        ),
        matched,
      );
    const e = matched[0],
      x = (label === "spent" ? e.outgoing : e.incoming).find(
        (a) => a.symbol === ref.symbol,
      );
    if (!x)
      return answer(
        t(
          "Open the matching entry to read the asset breakdown.",
          "请打开匹配记录查看分币种明细。",
        ),
        [e],
      );
    const value = money(x.amount < 0n ? -x.amount : x.amount, x);
    if (e.verified) {
      const w = money(e.verified.work, e.verified.asset),
        r = money(e.verified.reimbursement, e.verified.asset);
      return answer(
        t(
          "The payer’s signed receipt allocates " +
            w +
            " to work and " +
            r +
            " to reimbursements.",
          "付款人的签名收据确认，" + w + " 是工作收入，" + r + " 是报销。",
        ),
        [e],
      );
    }
    if (e.category === "unknown")
      return answer(
        t(
          "The transaction confirms " +
            value +
            (e.kind === "received" ? " came in." : " went out.") +
            " Its purpose still needs evidence.",
          "交易确认" +
            (e.kind === "received" ? "收到 " : "转出 ") +
            value +
            "。款项用途仍需凭据。",
        ),
        [e],
        e.kind === "received" ? e : null,
      );
    const names = {
      work: t("work income", "工作收入"),
      reimbursement: t("reimbursement", "报销"),
      own: t("a transfer between your wallets", "自己钱包互转"),
      expense: t("living costs", "生活支出"),
      personal: t("personal funds", "其他往来"),
    };
    return answer(
      t(
        "Your own classification records " +
          value +
          " as " +
          names[e.category] +
          ".",
        "根据你的个人分类，" + value + " 记为" + names[e.category] + "。",
      ),
      [e],
    );
  }
  if (label === "review") {
    const open = rows.filter(
      (e) => e.kind === "received" && e.category === "unknown" && !e.verified,
    );
    return answer(
      open.length
        ? t(
            open.length +
              " incoming " +
              (open.length === 1
                ? "payment still needs"
                : "payments still need") +
              " a purpose. Open a receipt to see what can be checked.",
            "有 " +
              open.length +
              " 笔来款的用途仍待核对。可以打开收据查找依据。",
          )
        : t(
            "All loaded incoming payments in this period have a purpose recorded.",
            "这个时段已载入的来款都有用途记录。",
          ),
      open,
      open.length === 1 ? open[0] : null,
    );
  }
  if (label === "swap") {
    const exchanges = rows.filter((e) => ["swap", "wrap"].includes(e.kind));
    return answer(
      t(
        exchanges.length +
          " " +
          (exchanges.length === 1 ? "conversion" : "conversions") +
          " in these entries. Exchanging assets adds zero to money received.",
        "这些记录里有 " +
          exchanges.length +
          " 笔兑换或封装；兑换取得的币计入收款的金额为零。",
      ),
      exchanges,
    );
  }
  const totals = statement(rows);
  if (label === "fee") {
    const paid = rows.filter((e) => e.fee > 0n),
      unknown = rows.filter((e) => e.raw.from === e.owner && e.raw.fee == null);
    return answer(
      t(
        "Known network fees paid by this wallet total ",
        "这个钱包已查明的网络费共 ",
      ) +
        quantity(totals.fee, 18, 18) +
        " ETH" +
        t(".", "。") +
        (unknown.length
          ? t(" Some fee data is missing.", "部分网络费暂未查全。")
          : ""),
      paid,
    );
  }
  const spent = label === "spent",
    amounts = [];
  for (const p of (spent ? totals.spending : totals.parts).values()) {
    const n = spent ? p.expense + p.personal + p.unknown : p[label];
    if (n > 0n) amounts.push(money(n, p));
  }
  const sources = rows.filter((e) =>
    spent
      ? e.kind === "sent" && e.category !== "own"
      : e.kind === "received" &&
        (e.verified ? e.verified[label] > 0n : e.category === label),
  );
  const heading =
    label === "work"
      ? t("Work income recorded", "已确认用途的工作收入")
      : label === "reimbursement"
        ? t("Reimbursements recorded", "已记入的报销")
        : t("Payments sent", "转出的款项");
  const nothing =
    label === "work"
      ? t(
          "No work income has been identified in these entries.",
          "这些记录中还没有认定为工作收入的款项。",
        )
      : label === "reimbursement"
        ? t(
            "No reimbursement has been identified in these entries.",
            "这些记录中还没有认定为报销的款项。",
          )
        : t(
            "There are no outgoing payments in these entries.",
            "这些记录中没有转出款项。",
          );
  return answer(
    amounts.length
      ? heading +
          t(" totals ", "合计 ") +
          amounts.join(zh ? "、" : " + ") +
          t(".", "。")
      : nothing,
    sources,
  );
}
