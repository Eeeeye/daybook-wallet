import {
  Interface,
  ZeroAddress,
  dnsEncode,
  ensNormalize,
  id,
  namehash,
} from "ethers";
import { lower, networks } from "./ledger.mjs";

// ENSIP-23 canonical proxy deployed by ENS DAO on Ethereum and Sepolia.
const universal = "0xeeeeeeee14d718c2b47d9923deab1335e144eeee";
const api = new Interface([
  "function resolve(bytes name,bytes data) view returns(bytes value,address resolver)",
  "function reverse(bytes lookupAddress,uint256 coinType) view returns(string primary,address resolver,address reverseResolver)",
]);
const profile = new Interface([
  "function addr(bytes32 node) view returns(address)",
  "function text(bytes32 node,string key) view returns(string)",
]);
const missing = new Set(
  [
    "ResolverNotFound(bytes)",
    "ReverseAddressMismatch(string,bytes)",
    "ResolverNotContract(bytes,address)",
  ].map((x) => id(x).slice(0, 10)),
);
async function rpc(url, method, params, signal) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal,
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  if (!r.ok) throw Error("network");
  const data = await r.json();
  if (data.error) {
    const revert =
      typeof data.error.data === "string" ? data.error.data.toLowerCase() : "";
    throw Error(missing.has(revert.slice(0, 10)) ? "unresolved" : "network");
  }
  if (data.result == null || data.result === "0x") throw Error("network");
  return data.result;
}
export async function atResolver(chain, fn) {
  for (const url of networks[chain]?.rpc || []) {
    try {
      const signal = AbortSignal.timeout(6000);
      const [chainId, block] = await Promise.all([
        rpc(url, "eth_chainId", [], signal),
        rpc(url, "eth_blockNumber", [], signal),
      ]);
      if (Number(BigInt(chainId)) !== Number(chain)) throw Error("network");
      const call = (data) =>
        rpc(url, "eth_call", [{ to: universal, data }, block], signal);
      return {
        ...(await fn(call)),
        chain: Number(chain),
        block: Number(BigInt(block)),
      };
    } catch (e) {
      if (e.message === "unresolved") throw e;
    }
  }
  throw Error("network");
}
async function record(call, name, method, args = []) {
  const lookup = profile.encodeFunctionData(method, [namehash(name), ...args]);
  const result = await call(
    api.encodeFunctionData("resolve", [dnsEncode(name), lookup]),
  );
  const [data, resolver] = api.decodeFunctionResult("resolve", result);
  if (!resolver || lower(resolver) === lower(ZeroAddress) || data === "0x")
    throw Error("unresolved");
  return {
    value: profile.decodeFunctionResult(method, data)[0],
    resolver: lower(resolver),
  };
}
function normalized(name) {
  try {
    const n = ensNormalize(name.trim());
    if (n.endsWith(".eth") && n.length <= 255) return n;
  } catch {}
  throw Error("name");
}
export async function ensIdentity(input, chain = 1, observe = atResolver) {
  const address = lower(input),
    given = address ? null : normalized(input);
  try {
    return await observe(chain, async (call) => {
      let name = given;
      if (address) {
        const raw = await call(
          api.encodeFunctionData("reverse", [address, 60]),
        );
        [name] = api.decodeFunctionResult("reverse", raw);
        if (!name) return { address, name: null, confirmed: false };
        if (name !== normalized(name)) throw Error("unresolved");
      }
      const { value, resolver } = await record(call, name, "addr");
      const dest = lower(value);
      if (!dest || dest === lower(ZeroAddress)) throw Error("unresolved");
      if (address && address !== dest)
        return { address, name: null, confirmed: false };
      return { name, address: dest, confirmed: true, resolver };
    });
  } catch (e) {
    if (address && e.message === "unresolved")
      return { address, name: null, confirmed: false };
    throw e;
  }
}
export function issuerEndpoint(input, chain = 1, observe = atResolver) {
  const name = normalized(input);
  return observe(chain, async (call) => {
    const [a, t] = await Promise.all([
      record(call, name, "addr"),
      record(call, name, "text", ["agent-endpoint[web]"]),
    ]);
    if (
      !lower(a.value) ||
      lower(a.value) === lower(ZeroAddress) ||
      a.resolver !== t.resolver
    )
      throw Error("mismatch");
    return {
      name,
      address: lower(a.value),
      endpoint: t.value,
      resolver: a.resolver,
    };
  });
}
