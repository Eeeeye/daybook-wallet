import { verifyTypedData, getAddress } from "ethers";
import { lower, decodeRecord } from "./ledger.mjs";

export const adviceTypes = {
  Receipt: [
    { name: "transactionHash", type: "bytes32" },
    { name: "recipient", type: "address" },
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "work", type: "uint256" },
    { name: "reimbursement", type: "uint256" },
    { name: "memo", type: "string" },
  ],
};
export const adviceDomain = (chainId) => ({
  name: "Daybook payment advice",
  version: "1",
  chainId,
});
export function checkAdvice(entry, advice, signer, memo) {
  if (!advice || !signer || entry.kind !== "received") return null;
  try {
    const message = { ...advice.message, memo: memo ?? advice.message.memo };
    if (
      typeof message.memo !== "string" ||
      message.memo.length > 280 ||
      message.transactionHash.toLowerCase() !== entry.raw.hash ||
      lower(message.recipient) !== entry.owner
    )
      return null;
    const token = lower(message.token);
    const sources = new Set(
      decodeRecord(entry.raw)
        .moves.filter(
          (m) => m.to === entry.owner && m.asset === token && m.amount > 0n,
        )
        .map((m) => m.from),
    );
    if (sources.size !== 1 || !sources.has(lower(signer))) return null;
    const amount = BigInt(message.amount),
      work = BigInt(message.work),
      reimbursement = BigInt(message.reimbursement);
    const receipt = entry.incoming.find((x) => x.id === token);
    if (
      !receipt ||
      entry.incoming.length !== 1 ||
      receipt.amount !== amount ||
      work < 0n ||
      reimbursement < 0n ||
      work + reimbursement !== amount
    )
      return null;
    const recovered = verifyTypedData(
      adviceDomain(entry.raw.chain),
      adviceTypes,
      message,
      advice.signature,
    );
    if (getAddress(signer) !== recovered) return null;
    return {
      work,
      reimbursement,
      asset: receipt,
      memo: message.memo,
      signer: recovered,
    };
  } catch {
    return null;
  }
}
