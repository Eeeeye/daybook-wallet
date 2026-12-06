import { quantity, short } from "./ledger.mjs";
import { flowAmounts, paymentGroups, paymentParty } from "./relationships.mjs";
import { liveUsdcChange } from "./network.mjs";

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
  function render() {
    dialog.dataset.screen = screen;
    body.replaceChildren();
    if (screen === "directory") directory();
    if (screen === "contact") contact();
    if (screen === "pair") pairDetail();
  }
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
    openContact: (address) => open("contact", address),
    openPair: (hash) => open("pair", hash),
  };
}
