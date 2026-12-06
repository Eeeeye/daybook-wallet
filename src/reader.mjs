import { checkAdvice } from "./advice.mjs";
import { decodeRecord, lower } from "./ledger.mjs";
import { ensIdentity, issuerEndpoint } from "./network.mjs";

function publicURL(value, base) {
  const url = new URL(value, base);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname) ||
    /\.(?:localhost|local|internal|test|onion)$/i.test(url.hostname)
  )
    throw Error("issuer");
  return url;
}
async function readSmall(url, signal) {
  const res = await fetch(url, {
    signal,
    redirect: "error",
    credentials: "omit",
    cache: "no-cache",
    referrerPolicy: "no-referrer",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw Error(res.status === 404 ? "noadvice" : "network");
  if (Number(res.headers.get("content-length")) > 32768) throw Error("issuer");
  const reader = res.body.getReader(),
    parts = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 32768) throw Error("issuer");
      parts.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  try {
    return JSON.parse(await new Blob(parts).text());
  } catch {
    throw Error("issuer");
  }
}
export function sourceOf(entry) {
  if (entry.kind !== "received" || entry.incoming.length !== 1) return "";
  const change = entry.incoming[0];
  const senders = [
    ...new Set(
      decodeRecord(entry.raw)
        .moves.filter(
          (m) => m.to === entry.owner && m.asset === change.id && m.amount > 0n,
        )
        .map((m) => m.from),
    ),
  ];
  return senders.length === 1 ? senders[0] : "";
}
export function trustedAdvice(entry, advice, signer) {
  const source = sourceOf(entry);
  if (
    !source ||
    source !== lower(signer) ||
    !checkAdvice(entry, advice, signer)
  )
    throw Error("mismatch");
  return { signer: source, advice };
}

// Discover the read-only journal advertised by a name. The service card and
// the application it advertises must share the HTTPS origin selected in ENS.
export async function discoverJournal(
  input,
  chain,
  { endpoint = issuerEndpoint, read = readSmall } = {},
) {
  const owner = await endpoint(input, chain);
  if (
    !lower(owner.address) ||
    /^0x0{40}$/i.test(owner.address) ||
    !owner.endpoint
  )
    throw Error("nodirectory");
  const origin = publicURL(owner.endpoint);
  const card = await read(origin.href, AbortSignal.timeout(6500));
  if (
    card?.name !== owner.name ||
    card.daybook?.protocol !== "wallet-journal/1" ||
    typeof card.daybook.journal !== "string"
  )
    throw Error("nodirectory");
  const journal = publicURL(card.daybook.journal, origin);
  if (journal.origin !== origin.origin || journal.search || journal.hash)
    throw Error("issuer");
  const capability = card.daybook.actions?.reconcileUSDC;
  let balanceAction = null;
  if (capability?.protocol === "daybook.usdc-balance/1" && capability.chainId === 1 &&
      capability.export === "reconcileUSDC" &&
      typeof capability.web === "string" && typeof capability.module === "string") {
    try {
      const web = publicURL(capability.web, origin);
      const module = publicURL(capability.module, origin);
      if ([web, module].every(url => url.origin === origin.origin && !url.hash && !url.search))
        balanceAction = { web: web.href, module: module.href };
    } catch {
      // A broken optional action cannot invalidate the journal itself.
    }
  }
  return { ...owner, card: origin.href, journal: journal.href, balanceAction };
}
// A Daybook issuer advertises its receipt directory using an ENSIP-26 web endpoint.
export async function investigate(
  entry,
  {
    exampleIssuer,
    onStep = () => {},
    identity = ensIdentity,
    endpoint = issuerEndpoint,
    read = readSmall,
  } = {},
) {
  const source = sourceOf(entry);
  if (!source) throw Error("noadvice");
  onStep("source");
  if (exampleIssuer) {
    if (source !== lower(exampleIssuer.signer)) throw Error("noadvice");
    onStep("document");
    const proof = trustedAdvice(
      entry,
      exampleIssuer.advice,
      exampleIssuer.signer,
    );
    return {
      ...proof,
      displayName: exampleIssuer.displayName,
      origin: "example",
    };
  }
  const verified = await identity(source, entry.raw.chain);
  if (
    !verified?.confirmed ||
    !verified.name ||
    lower(verified.address) !== source
  )
    throw Error("noidentity");
  onStep("directory", verified.name);
  const info = await endpoint(verified.name, entry.raw.chain);
  if (lower(info.address) !== source) throw Error("mismatch");
  if (!info.endpoint) throw Error("nodirectory");
  const origin = publicURL(info.endpoint);
  const card = await read(origin.href, AbortSignal.timeout(6500));
  if (
    card?.name !== verified.name ||
    typeof card.daybook?.receipts !== "string"
  )
    throw Error("nodirectory");
  const directory = publicURL(card.daybook.receipts, origin);
  if (directory.origin !== origin.origin || directory.search || directory.hash)
    throw Error("issuer");
  if (!directory.pathname.endsWith("/")) directory.pathname += "/";
  const location = new URL(entry.raw.hash + ".json", directory);
  onStep("document", verified.name);
  const advice = await read(location.href, AbortSignal.timeout(6500));
  const proof = trustedAdvice(entry, advice, source);
  return { ...proof, name: verified.name, origin: "ens", url: location.href };
}
