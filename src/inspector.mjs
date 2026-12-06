import { networks, quantity, short } from "./ledger.mjs";
import { flowAmounts, paymentGroups, paymentParty } from "./relationships.mjs";
import { liveUsdcChange } from "./network.mjs";
import { planPeriodReview, verifyReviewItem } from "./period-review.mjs";

function element(tag, label, className) {
  const node = document.createElement(tag);
  if (label != null) node.textContent = label;
  if (className) node.className = className;
  return node;
}
function action(label, fn, style = "inline-link") {
  const node = element("button", label, style);
  node.type = "button";
  node.addEventListener("click", fn);
  return node;
}
function external(label, url) {
  const node = element("a", label);
  node.href = url;
  node.target = "_blank";
  node.rel = "noopener noreferrer";
  return node;
}
function field(list, name, value, className = "") {
  const group = element("div");
  group.append(element("dt", name), element("dd", value, className));
  list.append(group);
}
const amountOf = (item) => quantity(item.amount, item.decimals, item.decimals);

// One inspector lets a user move from a pattern, to its exact addresses, to a receipt.
export function mountInspector({ context, openReceipt, saveAlias }) {
  const dialog = document.getElementById("activity-inspector");
  const title = document.getElementById("inspector-title");
  const body = document.getElementById("inspector-body");
  const highlights = document.getElementById("ledger-insights");
  let screen = "",
    detail = "",
    allMonths = false,
    verification;
  const tr = (en, zh) => (context().lang === "zh" ? zh : en);
  const when = (iso) =>
    new Intl.DateTimeFormat(context().lang === "zh" ? "zh-CN" : "en", {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }).format(new Date(iso));

  function notice(heading, sub, open) {
    const row = action("", open, "insight-row");
    const copy = element("span", null, "insight-copy");
    copy.append(element("strong", heading), element("small", sub));
    const arrow = element("span", "›", "chevron");
    arrow.setAttribute("aria-hidden", "true");
    row.append(copy, arrow);
    return row;
  }
  function updateHighlights() {
    const { current, name, pairs: available, period } = context();
    const pairs = available.filter(
      (pair) => period === "all" || pair.actual.raw.time.startsWith(period),
    );
    const recurring = paymentGroups(current)
      .filter((g) => g.received.length > 1)
      .sort((a, b) => b.received.length - a.received.length)[0];
    highlights.replaceChildren();
    for (const pair of pairs) {
      const units = amountOf(pair.actual.incoming[0]);
      highlights.append(
        notice(
          tr("Two deposits show " + units, "两笔来款都显示 " + units),
          tr(
            "Compare the senders and see how much USDC arrived.",
            "核对付款地址与代币合约，看实际到账多少 USDC。",
          ),
          () => open("pair", pair.other.raw.hash),
        ),
      );
    }
    if (recurring && !pairs.length) {
      const n = recurring.received.length,
        who = name(recurring.address);
      highlights.append(
        notice(
          tr(
            n + " payments from " + who,
            who + " 在这个时段转来了 " + n + " 笔款",
          ),
          tr("View payment history", "查看往来") +
            " · " +
            flowAmounts(recurring.received, "received").join(" + "),
          () => open("contact", recurring.address),
        ),
      );
    }
    highlights.hidden = !highlights.childElementCount;
  }
  function open(next, key = "") {
    verification?.abort();
    screen = next;
    detail = key;
    allMonths = false;
    render();
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    title.focus({ preventScroll: true });
  }
  function entryButton(entry) {
    const caption =
      when(entry.raw.time) +
      " · " +
      (entry.kind === "received" ? tr("Received", "收到") : tr("Sent", "转出"));
    return notice(
      caption,
      entry.changes.map((x) => amountOf(x) + " " + x.symbol).join(" + "),
      () => {
        dialog.close();
        openReceipt(entry.raw.hash);
      },
    );
  }
  function directory() {
    const { current, name, periodText } = context();
    title.textContent = tr("Payment history by address", "按地址查看往来");
    body.append(element("p", periodText, "fine muted"));
    const groups = paymentGroups(current);
    for (const g of groups) {
      const count = g.entries.length;
      const totals = ["received", "sent"].flatMap((side) => {
        const amounts = flowAmounts(g[side], side);
        return amounts.length
          ? [
              (side === "received" ? tr("In ", "收 ") : tr("Out ", "支 ")) +
                amounts.join(" + "),
            ]
          : [];
      });
      body.append(
        notice(
          name(g.address),
          tr(count + " payments", count + " 笔往来") +
            " · " +
            totals.join(" / "),
          () => open("contact", g.address),
        ),
      );
    }
    if (!groups.length)
      body.append(
        element(
          "p",
          tr(
            "No payments with a single counterparty in this period.",
            "本时段还没有能明确对应单一地址的收付款。",
          ),
          "muted",
        ),
      );
  }
  function contact() {
    const s = context(),
      address = detail;
    const rows = allMonths ? s.rows : s.current;
    const group = paymentGroups(rows).find((g) => g.address === address);
    title.textContent = s.name(address);
    body.append(
      action(tr("‹ All addresses", "‹ 查看全部往来地址"), () =>
        open("directory"),
      ),
    );
    const ids = element("dl", null, "inspector-facts");
    field(ids, tr("Wallet address", "完整地址"), address, "address-value");
    if (s.ens(address))
      field(ids, tr("Verified ENS name", "已核对的 ENS 名称"), s.ens(address));
    body.append(ids);
    const form = element("form", null, "alias-form");
    const label = element("label", null, "field");
    label.append(element("span", tr("Your private label", "本机备注名")));
    const input = element("input");
    input.maxLength = 40;
    input.value = s.alias(address);
    input.autocomplete = "off";
    label.append(input);
    const save = element("button", tr("Save", "保存"), "action");
    save.type = "submit";
    form.append(label, save);
    const message = element("p", "", "status");
    message.setAttribute("role", "status");
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const saved = saveAlias(address, input.value.trim());
      title.textContent = context().name(address);
      input.value = context().alias(address);
      message.textContent = saved
        ? tr("Label saved in this browser.", "备注名已保存到这个浏览器。")
        : tr("Label saved for this session.", "备注名已保留在本次会话。");
    });
    body.append(form, message);
    const bar = element("div", null, "history-scope");
    bar.append(element("h3", tr("Payments", "往来记录")));
    if (
      s.period !== "all" &&
      s.rows.some((e) => !e.raw.time.startsWith(s.period))
    ) {
      const select = element("select");
      select.setAttribute(
        "aria-label",
        tr("Contact history period", "往来记录时段"),
      );
      for (const [value, text] of [
        ["period", s.periodText],
        ["all", tr("All loaded months", "全部已载入月份")],
      ]) {
        const option = element("option", text);
        option.value = value;
        select.append(option);
      }
      select.value = allMonths ? "all" : "period";
      select.addEventListener("change", () => {
        allMonths = select.value === "all";
        render();
        body.querySelector("select")?.focus();
      });
      bar.append(select);
    } else bar.append(element("span", s.periodText, "fine muted"));
    body.append(bar);
    if (!group) return;
    const totals = element("dl", null, "inspector-facts");
    for (const side of ["received", "sent"])
      if (group[side].length) {
        const n = group[side].length;
        field(
          totals,
          side === "received"
            ? tr("Received (" + n + ")", "收款 " + n + " 笔")
            : tr("Sent (" + n + ")", "转出 " + n + " 笔"),
          flowAmounts(group[side], side).join(" + "),
        );
      }
    body.append(totals, ...group.entries.map(entryButton));
  }
  function pairDetail() {
    const s = context();
    const pair = s.pairs.find((p) => p.other.raw.hash === detail);
    if (!pair) return;
    const units = amountOf(pair.actual.incoming[0]);
    title.textContent = tr(
      "Two deposits, one USDC payment",
      "两笔来款，只有一笔是 USDC",
    );
    const seconds = Math.round(
      Math.abs(
        Date.parse(pair.actual.raw.time) - Date.parse(pair.other.raw.time),
      ) / 1000,
    );
    body.append(
      element(
        "p",
        tr(
          "Both show " +
            units +
            " and the senders shorten to " +
            short(paymentParty(pair.actual)) +
            ". They arrived " +
            seconds +
            " seconds apart.",
          "两笔都显示 " +
            units +
            "，付款地址都可缩写为 " +
            short(paymentParty(pair.actual)) +
            "。两笔相隔 " +
            seconds +
            " 秒。",
        ),
        "inspector-intro",
      ),
    );
    const grid = element("div", null, "compare-grid");
    for (const entry of [pair.actual, pair.other]) {
      const x = entry.incoming[0],
        checked = entry === pair.actual;
      const section = element(
        "section",
        null,
        "compare-receipt" + (checked ? " official" : ""),
      );
      const head = element("div", null, "compare-head");
      head.append(
        element(
          "h3",
          checked ? tr("USDC", "USDC") : tr("Different token", "另一种代币"),
        ),
        element("strong", checked ? "+" + units + " USDC" : "0 USDC"),
      );
      section.append(head);
      const list = element("dl", null, "inspector-facts");
      field(list, tr("Token symbol", "代币符号"), x.symbol.split(" · ")[0]);
      field(list, tr("Token contract", "代币合约"), x.id, "address-value");
      field(
        list,
        tr("Sender", "付款地址"),
        paymentParty(entry),
        "address-value",
      );
      const foot = element("div", null, "compare-footer");
      const time = element(
        "time",
        new Date(entry.raw.time).toISOString().slice(11, 19) + " UTC",
        "fine muted",
      );
      time.dateTime = entry.raw.time;
      foot.append(
        action(tr("Open receipt", "打开回执"), () => {
          dialog.close();
          openReceipt(entry.raw.hash);
        }),
        time,
      );
      section.append(list, foot);
      grid.append(section);
    }
    body.append(grid);
    const controls = element("div", null, "compare-actions"),
      progress = element("p", "", "status");
    progress.setAttribute("role", "status");
    const check = action(
      tr("Recheck both receipts on chain", "到链上复核这两笔"),
      async () => {
        const controller = new AbortController();
        verification = controller;
        check.disabled = true;
        progress.textContent = tr(
          "Reading both Ethereum receipts…",
          "正在读取两份以太坊回执…",
        );
        try {
          const amounts = await Promise.all(
            [pair.actual, pair.other].map((e) =>
              liveUsdcChange(e.raw, e.owner, controller.signal),
            ),
          );
          if (controller.signal.aborted) return;
          if (
            amounts[0] !== pair.actual.incoming[0].amount ||
            amounts[1] !== 0n
          )
            throw Error("inconsistent");
          progress.textContent =
            tr(
              "Verified on chain. The two receipts contributed ",
              "链上已复核，两笔交易分别到账 ",
            ) +
            quantity(amounts[0], 6, 6) +
            tr(" USDC and ", " USDC 和 ") +
            quantity(amounts[1], 6, 6) +
            tr(" USDC.", " USDC。");
        } catch (error) {
          if (!controller.signal.aborted)
            progress.textContent =
              error.message === "inconsistent"
                ? tr(
                    "The latest receipts differ. Reopen the transactions to review.",
                    "最新回执与当前记录有差异，请分别打开交易核对。",
                  )
                : tr(
                    "A live node is unavailable. You can retry or open either receipt.",
                    "实时节点暂不可用，可以重试，或分别打开回执。",
                  );
        } finally {
          if (!controller.signal.aborted) check.disabled = false;
        }
      },
      "action",
    );
    controls.append(
      check,
      external(
        tr("Circle’s USDC contracts ↗", "Circle 公布的 USDC 合约 ↗"),
        "https://developers.circle.com/stablecoins/usdc-contract-addresses",
      ),
    );
    body.append(controls, progress);
  }
  function periodReview() {
    const { chain, current, pairs, period, periodText, wallet } = context();
    const { checks, pending } = planPeriodReview(current);
    title.textContent = tr("Check this statement", "核对这期账单");
    body.append(
      element(
        "p",
        [
          periodText,
          networks[chain].name,
          tr(
            current.length +
              (current.length === 1 ? " loaded entry" : " loaded entries"),
            "已载入 " + current.length + " 笔",
          ),
        ].join(" · "),
        "fine muted",
      ),
    );
    const firstPair = pairs.find(({ actual }) => current.includes(actual));
    if (firstPair) {
      const amount = amountOf(firstPair.actual.incoming[0]);
      const sender = short(paymentParty(firstPair.actual));
      body.append(
        element(
          "p",
          tr(
            "Two deposits both show " +
              amount +
              " from " +
              sender +
              ". Did the wallet get paid twice?",
            "两笔来款都显示 " +
              sender +
              " 转来 " +
              amount +
              "。钱包真的收了两次钱吗？",
          ),
          "inspector-intro",
        ),
      );
    }
    const list = element("ol", null, "review-list");
    const output = [];
    for (const check of checks) {
      const item = element("li");
      const deposit = check.type === "usdc";
      item.append(
        element(
          "strong",
          deposit
            ? tr("Same amount and similar sender", "同额来款，付款地址相似")
            : tr(
                "Uniswap v" + check.pool.version + " exchange",
                "Uniswap v" + check.pool.version + " 兑换",
              ),
        ),
      );
      item.append(
        element(
          "p",
          deposit
            ? tr(
                "Read the USDC contract’s transfers in this receipt.",
                "读取这笔回执里 USDC 合约实际转入和转出的金额。",
              )
            : tr(
                "Ask the factory which pool executed this trade at its original block.",
                "向工厂合约查询成交区块的交易池，然后与回执核对。",
              ),
          "fine muted",
        ),
      );
      const source = external(
        "#" + check.row.raw.block + " · " + short(check.row.raw.hash) + " ↗",
        networks[chain].explorer + "/tx/" + check.row.raw.hash,
      );
      const verdict = element("p", "", "review-verdict");
      item.append(source, verdict);
      list.append(item);
      output.push(verdict);
    }
    const status = element("p", "", "review-status");
    status.setAttribute("role", "status");
    if (checks.length) {
      body.append(list);
      const run = action(
        tr("Run on-chain checks", "开始链上核对"),
        async () => {
          verification?.abort();
          const controller = new AbortController();
          verification = controller;
          run.disabled = true;
          download.hidden = true;
          results = [];
          checkedAt = "";
          output.forEach((p) => {
            p.textContent = "";
          });
          status.textContent = tr(
            "Reading public chain data…",
            "正在读取链上数据…",
          );
          try {
            for (let start = 0; start < checks.length; start += 3) {
              const batch = await Promise.all(
                checks
                  .slice(start, start + 3)
                  .map((check) => verifyReviewItem(check, controller.signal)),
              );
              if (controller.signal.aborted) return;
              batch.forEach((result, n) => {
                const line = output[start + n];
                if (result.status === "verified") {
                  line.textContent =
                    result.type === "usdc"
                      ? tr(
                          result.usdc + " USDC received",
                          "实际到账 " + result.usdc + " USDC",
                        )
                      : tr(
                          "Pool confirmed at block " + result.block,
                          "交易池已在区块 " + result.block + " 核实",
                        );
                } else {
                  line.textContent =
                    result.status === "conflict"
                      ? tr(
                          "Receipt mismatch. Open the source before counting it.",
                          "回执与账本有出入，请打开原始交易核对。",
                        )
                      : tr(
                          "Node unavailable. Retry to verify this entry.",
                          "节点未返回结果，请重试这一笔。",
                        );
                }
                line.dataset.state = result.status;
              });
              results.push(...batch);
              status.textContent =
                tr("Checked ", "已检查 ") +
                results.length +
                " / " +
                checks.length;
            }
            const ok = results.filter((r) => r.status === "verified").length;
            const summary = [
              tr(
                ok + " of " + checks.length + " checks verified.",
                checks.length + " 项中有 " + ok + " 项取得链上证据。",
              ),
            ];
            const money = results.filter((r) => r.type === "usdc");
            if (money.length && money.every((r) => r.status === "verified")) {
              const total = money.reduce((n, r) => n + BigInt(r.units), 0n);
              summary.push(
                tr(
                  "These similar deposits contributed ",
                  "这些相似来款合计到账 ",
                ) +
                  quantity(total, 6, 6) +
                  " USDC.",
              );
            }
            const pools = results.filter((r) => r.type === "pool");
            if (pools.length && pools.every((r) => r.status === "verified"))
              summary.push(
                tr(
                  "The verified exchanges add zero to payments received.",
                  "已核实的兑换计入收款的金额为零。",
                ),
              );
            status.textContent = summary.join(" ");
            checkedAt = new Date().toISOString();
            download.hidden = false;
            run.textContent = tr("Check again", "重新核对");
          } catch (error) {
            if (!controller.signal.aborted) {
              status.textContent = tr(
                "The check was interrupted. Retry to finish.",
                "核对中断，可以重试。",
              );
            }
          } finally {
            if (!controller.signal.aborted) run.disabled = false;
          }
        },
        "action",
      );
      let results = [],
        checkedAt = "";
      const download = action(tr("Download evidence", "下载核对凭据"), () => {
        const report = {
          wallet,
          chain,
          period,
          checkedAt,
          loadedEntries: current.length,
          checks: results,
          purposeUnconfirmed: pending.map((r) => r.raw.hash),
        };
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(report, null, 2)], {
            type: "application/json",
          }),
        );
        const link = element("a");
        link.href = url;
        link.download = "daybook-" + wallet + "-" + period + ".json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
      download.hidden = true;
      const controls = element("div", null, "review-actions");
      controls.append(run, download);
      body.append(controls, status);
    } else {
      body.append(
        element(
          "p",
          tr(
            "The loaded entries contain no matching deposit pair or Uniswap exchange to recheck.",
            "这期已载入的记录中，没有需要复核的相似来款或 Uniswap 兑换。",
          ),
          "inspector-intro",
        ),
      );
    }
    if (pending.length) {
      const details = element("details", null, "review-pending");
      details.append(
        element(
          "summary",
          tr(
            "Payment purpose still open (" + pending.length + ")",
            "仍待确认用途的来款（" + pending.length + "）",
          ),
        ),
      );
      details.append(
        element(
          "p",
          tr(
            "Amounts establish what arrived. Open a payment to look for a signed explanation from its sender.",
            "链上金额能证明到账。打开来款，可以继续找付款人签过名的用途说明。",
          ),
          "fine muted",
        ),
      );
      for (const row of pending) details.append(entryButton(row));
      body.append(details);
    }
  }
  function render() {
    dialog.dataset.screen = screen;
    body.replaceChildren();
    if (screen === "directory") directory();
    if (screen === "contact") contact();
    if (screen === "pair") pairDetail();
    if (screen === "review") periodReview();
  }
  document
    .getElementById("open-review")
    .addEventListener("click", () => open("review"));
  document
    .getElementById("open-parties")
    .addEventListener("click", () => open("directory"));
  document
    .getElementById("close-inspector")
    .addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    verification?.abort();
  });
  return {
    updateHighlights,
    openReview: () => open("review"),
    openContact: (address) => open("contact", address),
    openPair: (hash) => open("pair", hash),
  };
}
