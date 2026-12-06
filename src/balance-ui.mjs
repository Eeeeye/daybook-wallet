import { addressInput, quantity, short, validHash } from "./ledger.mjs";
import { discoverJournal } from "./reader.mjs";
import sample from "../evidence/uniswap/mainnet-v2.json";

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
let lang = params.get("lang") === "zh" ? "zh" : "en";
let controller, result, provider, phase = "", failure = "";
const t = (en, zh) => lang === "zh" ? zh : en;
const words = {
  title: ["Why did my USDC drop?", "我的 USDC 为什么少了？"],
  intro: ["Check one Ethereum transaction against your wallet’s USDC balances before and after its block.", "核对一笔以太坊主网交易，看看成交区块前后，你钱包里的 USDC 到了哪里。"],
  agent: ["Agent name", "对账 Agent 的名称"], directory: ["Name network", "名称所在网络"],
  wallet: ["Wallet on Ethereum", "以太坊主网钱包"], hash: ["Transaction hash", "交易哈希"],
  check: ["Explain the change", "查明变化原因"], example: ["Use a real transaction", "填入一笔真实交易"],
  using: ["Reconciliation service", "对账服务"], evidence: ["How Daybook checked this", "Daybook 是怎么核实的"],
  editInputs: ["Change wallet or transaction", "更换钱包或交易"],
  serviceProof: ["Service found through ENS", "通过 ENS 找到的服务"],
  opening: ["Opening USDC balance", "期初 USDC 余额"], selected: ["This transaction", "这笔交易的变动"],
  closing: ["Closing USDC balance", "期末 USDC 余额"], usdc: ["USDC", "USDC"],
  receipt: ["Open original transaction ↗", "打开原始交易 ↗"], download: ["Download evidence", "下载核对凭据"],
  discovery: ["Finding the reconciliation service through ENS…", "正在通过 ENS 查找对账服务…"],
  transaction: ["Reading the Ethereum transaction and wallet movements…", "正在读取以太坊交易及钱包的实际收支…"],
  balances: ["Comparing both historical balances with every USDC transfer in this block…", "正在比对两个区块的历史余额与本区块的所有 USDC 往来…"],
  uniswap: ["Checking the swap against the Uniswap factory at its execution block…", "正在向成交区块的 Uniswap 工厂核实兑换…"],
  address: ["Enter a valid Ethereum wallet address.", "请填写有效的以太坊钱包地址。"],
  hashError: ["Enter a full transaction hash (0x followed by 64 hexadecimal characters).", "请输入完整的交易哈希，0x 后有 64 个十六进制字符。"],
  name: ["Enter a valid .eth name.", "请输入有效的 .eth 名称。"],
  unresolved: ["This name did not resolve on the selected network.", "所选网络上未解析到这个名称。"],
  service: ["This ENS name has not published a compatible USDC reconciliation service.", "这个 ENS 名称尚未公布兼容的 USDC 对账服务。"],
  unrelated: ["This wallet has no activity in the selected transaction.", "所选钱包没有参与这笔交易。"],
  missing: ["Ethereum could not find the submitted transaction.", "在以太坊主网上未找到这笔交易。"],
  pending: ["This transaction is still pending. Check again after confirmation.", "这笔交易尚未确认，请在上链后重新核对。"],
  inconsistent: ["The chain evidence disagreed. Refresh and check this transaction again.", "链上证据存在冲突，请刷新后重新核对。"],
  network: ["A public data source could not be reached. Run the check again.", "暂时无法读取公共数据源，可以重新核对。"],
};
const label = key => t(...words[key]);
const number = (units, decimals = 6, signed = false) => {
  if (units === undefined || units === null) return "—";
  const n = BigInt(units);
  return (n < 0n ? "−" : signed && n > 0n ? "+" : "") + quantity(n, decimals, decimals);
};
const blockLabel = n => t("Block ", "区块 ") + n.toLocaleString("en-US");
const networkName = id => id === 11155111 ? "Sepolia" : "Ethereum";
function displayAsset(asset) {
  const units = BigInt(asset.units), amount = units < 0n ? -units : units;
  if (asset.decimals <= 6) return number(amount, asset.decimals) + " " + asset.symbol;
  const scale = 10n ** BigInt(asset.decimals - 6);
  if (amount < scale || amount % scale === 0n) return number(amount, asset.decimals) + " " + asset.symbol;
  return "≈" + number((amount + scale / 2n) / scale, 6) + " " + asset.symbol;
}
function serviceLabel() {
  $("service-name").textContent = $("name").value.trim() + " · " + networkName(Number($("directory").value));
}
const explorer = "https://etherscan.io";
function link(text, url) {
  const a = document.createElement("a");
  a.textContent = text;
  a.href = url;
  a.target = "_blank";
  a.rel = "noreferrer";
  return a;
}
function fact(title, value) {
  const group = document.createElement("div"), key = document.createElement("dt"), data = document.createElement("dd");
  key.textContent = title;
  data.textContent = value;
  group.append(key, data);
  $("facts").append(group);
}
function requestURL(base = location.href) {
  const url = new URL(base);
  url.search = "";
  url.hash = "";
  const fields = { lang, agent: $("name").value.trim(), directory: $("directory").value,
    wallet: $("wallet").value.trim(), tx: $("tx").value.trim() };
  for (const [key, value] of Object.entries(fields)) if (value) url.searchParams.set(key, value);
  return url;
}
function status() {
  const message = failure || phase;
  $("progress").textContent = message ? label(message) : "";
  $("progress").classList.toggle("warn", Boolean(failure));
  $("progress").classList.toggle("in-progress", Boolean(phase && !failure));
}
function render() {
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  document.title = label("title") + " · Daybook";
  $("title").textContent = label("title");
  $("language").textContent = t("中文", "English");
  $("back").href = "./?lang=" + lang;
  for (const el of document.querySelectorAll("[data-label]")) el.textContent = label(el.dataset.label);
  serviceLabel();
  status();
  if (!result) return;
  const r = result, b = r.balance, uni = r.uniswap, n = BigInt(r.transactionUnits);
  const verified = r.status === "verified", swap = r.status !== "conflict" && uni.fullUsdcAttribution;
  $("checked-inputs").textContent = short(r.wallet) + " · " + provider.name + " (" + networkName(provider.chain) + ")";
  $("result").hidden = false;
  $("state").classList.toggle("warn", !verified);
  $("state").textContent = verified ? t("Reconciled on Ethereum", "已与以太坊余额核平") :
    r.status === "conflict" ? t("Evidence conflict", "证据存在冲突") : t("Partially verified", "部分证据待核实");
  const others = r.changes.filter(x => x.asset !== r.token);
  const exchanged = uni.counterAssets || [];
  const assets = exchanged.map(x => x.symbol).join(" + ");
  const heading = swap && assets ? (n < 0n ? t("USDC exchanged for " + assets, "USDC 已兑换为 " + assets) :
    t(assets + " exchanged for USDC", assets + " 已兑换为 USDC")) :
    n === 0n ? t("This transaction moved no net USDC", "这笔交易的 USDC 净变动为零") :
    n < 0n ? t("USDC left this wallet", "USDC 从这个钱包转出") : t("USDC entered this wallet", "这个钱包收到 USDC");
  $("result-title").textContent = heading;
  $("result-detail").textContent = r.status === "conflict" ?
    t("The balances, transfers or pool evidence disagree. Review the original transaction.", "余额、转账或交易池证据存在冲突，请核查原始交易。") :
    b.status === "unavailable" ? t("The receipt is available. Historical balances could not be read.", "已读到交易回执，历史余额暂时无法取得。") :
    uni.status === "unavailable" ? t("Historical pool verification is unavailable. The exchange classification is pending.", "暂时无法核验历史交易池，兑换分类仍待确认。") :
    uni.status === "verified" && !swap ? t("A Uniswap swap was verified. Some USDC also moved through other addresses, so the reported change cannot all be assigned to that swap.", "已核实一笔 Uniswap 兑换。还有 USDC 经其他地址流转，当前证据无法把全部差额归入这笔兑换。") :
    swap ? t("The tokens changed form in a verified Uniswap pool. The wallet’s network fee is listed separately.", "资金在已核实的 Uniswap 池中换成了另一种代币，网络费单独列出。") :
    r.kind === "partial" || r.kind === "activity" ? t("The receipt shows the USDC movement. Its purpose needs further evidence.", "回执显示了 USDC 变动，具体用途仍需其他证据。") :
    t("This receipt is reconciled from the selected wallet’s perspective.", "以下按所选钱包的视角核对这笔交易。");
  $("opening").textContent = number(b.opening);
  $("closing").textContent = number(b.closing);
  $("movement").textContent = number(r.transactionUnits, 6, true);
  $("movement-label").textContent = n < 0n ? t("Left the wallet", "钱包转出") :
    n > 0n ? t("Entered the wallet", "钱包收到") : t("Net USDC movement", "USDC 净变动");
  $("return-leg").hidden = $("asset-arrow").hidden = !(swap && exchanged.length);
  $("asset-arrow").textContent = n < 0n ? "→" : "←";
  $("return-label").textContent = n < 0n ? t("Returned to the wallet", "兑换后收到") : t("Exchanged from", "兑换时付出");
  $("return-amount").textContent = exchanged.map(displayAsset).join(" + ");
  $("asset-exact").textContent = others.length ? t("Exact wallet movements: ", "其他代币的精确变动：") +
    others.map(x => number(x.units, x.decimals, true) + " " + x.symbol).join(" · ") : "";
  $("opening-block").textContent = blockLabel(r.block - 1);
  $("closing-block").textContent = blockLabel(r.block);
  const other = $("others");
  other.replaceChildren();
  if (b.others?.length) {
    other.append(t("Other USDC activity in this block: ", "本区块还有其他 USDC 往来：") + number(b.other, 6, true) + " USDC · ");
    for (const item of b.others) other.append(link(short(item.hash), explorer + "/tx/" + item.hash), " ");
  }
  other.hidden = !other.hasChildNodes();
  $("remainder").textContent = b.residual == null ? "" :
    t("Unexplained balance difference: ", "尚未解释的余额差额：") + number(b.residual, 6, true) + " USDC";
  $("facts").replaceChildren();
  if (r.externalUsdcPaid !== null) fact(t("External payment", "对外付款"), number(r.externalUsdcPaid) + " USDC");
  fact(t("Wallet’s network fee", "钱包支付的网络费"), r.ownGasWei == null ? t("Unavailable", "待核实") : number(r.ownGasWei, 18) + " ETH");
  const ens = $("ens-proof");
  ens.replaceChildren(link(provider.name, provider.card), " · " + networkName(provider.chain) + " · " + blockLabel(provider.block));
  const pools = $("pool-proof");
  pools.replaceChildren();
  $("tx-source").textContent = uni.status === "unused" ? t("Ethereum receipt", "以太坊回执") : "Uniswap";
  for (const pool of uni.pools) {
    if (pools.hasChildNodes()) pools.append(" · ");
    pools.append(link("v" + pool.version + " " + pool.method, explorer + "/address/" + pool.factory), " → ",
      link(short(pool.pool), explorer + "/address/" + pool.pool), " · " + blockLabel(pool.block));
  }
  if (!pools.hasChildNodes()) pools.textContent = uni.status === "unused" ? blockLabel(r.block) : t("Awaiting verification", "待核验");
  $("receipt").href = explorer + "/tx/" + r.transaction;
}
function clearResult() {
  controller?.abort();
  controller = result = provider = null;
  phase = failure = "";
  $("result").hidden = $("continue-at").hidden = true;
  $("evidence").open = false;
  $("request-details").open = true;
  $("edit-inputs").hidden = true;
  $("run").disabled = false;
  status();
}
function fillExample() {
  $("wallet").value = sample.wallet;
  $("tx").value = sample.checks[0].hash;
}
$("example").onclick = () => { clearResult(); fillExample(); history.replaceState(null, "", requestURL()); };
for (const id of ["name", "directory", "wallet", "tx"]) $(id).addEventListener("input", () => { clearResult(); serviceLabel(); });
$("name").addEventListener("invalid", () => { $("service-choice").open = true; });
$("language").onclick = () => {
  lang = lang === "en" ? "zh" : "en";
  history.replaceState(null, "", requestURL());
  render();
};
$("download").onclick = () => {
  if (!result || !provider) return;
  const payload = { agent: { name: provider.name, chainId: provider.chain, block: provider.block,
    owner: provider.address, resolver: provider.resolver, card: provider.card, action: provider.balanceAction }, ...result };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2) + "\n"], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "daybook-usdc-" + result.transaction + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
};
$("request").onsubmit = async event => {
  event.preventDefault();
  clearResult();
  const run = new AbortController();
  controller = run;
  $("run").disabled = true;
  const update = key => { if (controller === run) { phase = key; status(); } };
  try {
    const wallet = addressInput($("wallet").value), transaction = $("tx").value.trim().toLowerCase();
    if (!wallet) throw Error("address");
    if (!validHash(transaction)) throw Error("hashError");
    history.replaceState(null, "", requestURL());
    update("discovery");
    const named = await discoverJournal($("name").value.trim(), Number($("directory").value));
    run.signal.throwIfAborted();
    const action = named.balanceAction;
    if (!action) throw Error("service");
    const here = new URL(location.pathname, location.origin);
    if (action.web !== here.href) {
      const jump = $("continue-at");
      jump.href = requestURL(action.web).href;
      jump.textContent = t("Open the service published by ", "打开这个名称公布的服务：") + named.name + " ↗";
      jump.hidden = false;
      return;
    }
    // Execute only this application's own module. A differently hosted ENS
    // service opens on its own origin and never runs inside this journal.
    const installed = new URL("./actions/reconcile-usdc.js", here);
    if (action.module !== installed.href) throw Error("service");
    const { reconcileUSDC } = await import(installed.href);
    run.signal.throwIfAborted();
    const report = await reconcileUSDC({ wallet, transaction }, { signal: run.signal, onProgress: update });
    run.signal.throwIfAborted();
    provider = named;
    result = report;
    render();
    $("edit-inputs").hidden = false;
    $("request-details").open = false;
    $("result").focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  } catch (error) {
    if (run.signal.aborted) return;
    failure = ["nodirectory", "noadvice", "issuer", "mismatch"].includes(error.message) ? "service" :
      Object.hasOwn(words, error.message) ? error.message : "network";
  } finally {
    if (controller === run) {
      controller = null;
      phase = "";
      $("run").disabled = false;
      status();
    }
  }
};
if (params.get("example") === "1") fillExample();
for (const [id, key] of [["name", "agent"], ["wallet", "wallet"], ["tx", "tx"]])
  if (params.get(key)) $(id).value = params.get(key);
$("directory").value = params.get("directory") === "1" ? "1" : "11155111";
render();
if (params.get("check") === "1" && addressInput($("wallet").value) && validHash($("tx").value))
  $("request").requestSubmit();
