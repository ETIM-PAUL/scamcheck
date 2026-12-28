// Says who could take what if a transaction is sent or a message is signed.
// Offline and read-only: it never connects to a wallet, signs or sends anything.
import { decodeFunctionData, getAddress, isAddress, parseAbi, formatUnits } from "viem";
import { english } from "viem/accounts";
import type { Risk } from "../schema.js";

export type Token = { address?: string; symbol?: string; decimals?: number };
export type Finding = {
  action: "approval" | "transfer" | "revoke" | "unknown";
  risk: Risk;
  who: string | null; // the address that gains access or receives
  unlimited: boolean;
  summary: string;
};

const abi = parseAbi([
  "function approve(address spender, uint256 amount)",
  "function increaseAllowance(address spender, uint256 added)",
  "function setApprovalForAll(address operator, bool approved)",
  "function transfer(address to, uint256 amount)",
  "function transferFrom(address from, address to, uint256 amount)",
  "function safeTransferFrom(address from, address to, uint256 tokenId)",
  "function safeTransferFrom(address from, address to, uint256 tokenId, bytes data)",
  "function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes data)",
  "function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)",
  "function approve(address token, address spender, uint160 amount, uint48 expiration)", // Permit2
]);

// Some tokens cap allowances at 96 bits, so anything this large is unlimited in practice.
const UNLIMITED = 2n ** 96n - 1n;

const unknown = (summary: string): Finding => ({
  action: "unknown", risk: "not_enough_information", who: null, unlimited: false, summary,
});

function address(value: unknown): string {
  if (typeof value !== "string" || !isAddress(value, { strict: false })) throw new Error("bad address");
  return getAddress(value.toLowerCase());
}

function number(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === "string" && /^(\d+|0x[0-9a-fA-F]+)$/.test(value)) return BigInt(value);
  throw new Error("bad number");
}

const tokenName = (token: Token) =>
  token.symbol ?? (token.address ? `the token at ${token.address}` : "this token");

function quantity(value: bigint, token: Token): string {
  return token.decimals === undefined
    ? `${value} of the smallest units of ${tokenName(token)}`
    : `${formatUnits(value, token.decimals)} ${tokenName(token)}`;
}

function allowance(spender: string, value: bigint, token: Token): Finding {
  if (value === 0n) {
    return {
      action: "revoke", risk: "no_warning_signs", who: spender, unlimited: false,
      summary: `This removes ${spender}'s permission to spend ${tokenName(token)}.`,
    };
  }
  const unlimited = value >= UNLIMITED;
  return {
    action: "approval", risk: unlimited ? "high" : "suspicious", who: spender, unlimited,
    summary: unlimited
      ? `This lets ${spender} take all of ${tokenName(token)} in your wallet, including any you receive later, until you revoke it.`
      : `This lets ${spender} take up to ${quantity(value, token)} from your wallet.`,
  };
}

const transfer = (to: string, what: string): Finding => ({
  action: "transfer", risk: "suspicious", who: to, unlimited: false, summary: `This sends ${what} to ${to}.`,
});

// Transaction data, as hex. `token` describes the contract being called.
export function explainCalldata(data: string, token: Token = {}): Finding {
  let call;
  try {
    call = decodeFunctionData({ abi, data: data.trim() as `0x${string}` });
  } catch {
    return unknown("This action could not be read, so what it can take is unknown. Do not approve it unless you know what it does.");
  }
  const args = call.args as readonly unknown[];
  switch (call.functionName) {
    case "approve": {
      if (args.length === 4) {
        const [asset, spender, amount] = args;
        return allowance(address(spender), number(amount), { address: address(asset) });
      }
      const [spender, value] = [address(args[0]), number(args[1])];
      const finding = allowance(spender, value, token);
      // NFTs use the same call, where the number is an item ID and zero is a real item.
      if (token.decimals === undefined && value < UNLIMITED) {
        return {
          ...finding, action: "approval", risk: "suspicious",
          summary: `This gives ${spender} permission over ${tokenName(token)}: either NFT number ${value}, or ${value} of its smallest units.`,
        };
      }
      return finding;
    }
    case "increaseAllowance": {
      const finding = allowance(address(args[0]), number(args[1]), token);
      return finding.action === "approval" && !finding.unlimited
        ? { ...finding, summary: `This raises what ${finding.who} can take from your wallet by ${quantity(number(args[1]), token)}.` }
        : finding;
    }
    case "setApprovalForAll": {
      const operator = address(args[0]);
      return args[1]
        ? {
            action: "approval", risk: "high", who: operator, unlimited: true,
            summary: `This lets ${operator} take every NFT you hold in this collection, including any you get later, until you revoke it.`,
          }
        : {
            action: "revoke", risk: "no_warning_signs", who: operator, unlimited: false,
            summary: `This removes ${operator}'s access to your NFTs in this collection.`,
          };
    }
    case "transfer":
      return transfer(address(args[0]), quantity(number(args[1]), token));
    case "transferFrom": {
      const what = token.decimals === undefined
        ? `${number(args[2])} (an NFT number, or smallest units) of ${tokenName(token)} from ${address(args[0])}`
        : `${quantity(number(args[2]), token)} from ${address(args[0])}`;
      return transfer(address(args[1]), what);
    }
    case "safeTransferFrom": {
      const item = args.length === 5 ? `${number(args[3])} of item ${number(args[2])}` : `NFT number ${number(args[2])}`;
      return transfer(address(args[1]), `${item} from ${address(args[0])}`);
    }
    case "permit":
      return allowance(address(args[1]), number(args[2]), token);
  }
}

// An EIP-712 signature request (eth_signTypedData). Signing costs no fee but can give away funds.
export function explainTypedData(request: unknown): Finding {
  try {
    const { primaryType, domain, message } = request as Record<string, any>;
    const findings: Finding[] = [];
    if (primaryType === "Permit") {
      const token = { address: address(domain.verifyingContract) };
      // DAI's older form says yes or no instead of an amount.
      const value = "allowed" in message ? (message.allowed ? UNLIMITED : 0n) : number(message.value);
      findings.push(allowance(address(message.spender), value, token));
    } else if (primaryType === "PermitSingle" || primaryType === "PermitBatch") {
      for (const d of [message.details].flat()) {
        findings.push(allowance(address(message.spender), number(d.amount), { address: address(d.token) }));
      }
    } else if (/^Permit(Batch)?(Witness)?TransferFrom$/.test(primaryType)) {
      for (const p of [message.permitted].flat()) {
        const spender = address(message.spender);
        const amount = number(p.amount);
        const token = { address: address(p.token) };
        const what = amount >= UNLIMITED ? `all of ${tokenName(token)}` : `up to ${quantity(amount, token)}`;
        findings.push({
          action: "transfer", risk: "high", who: spender, unlimited: amount >= UNLIMITED,
          summary: `Signing this lets ${spender} move ${what} out of your wallet.`,
        });
      }
    }
    if (!findings.length) throw new Error("unsupported");

    // A signature is free and invisible on chain until used, so any grant here is high risk.
    const grants = findings.filter((f) => f.action !== "revoke");
    const worst = grants.find((f) => f.unlimited) ?? grants[0] ?? findings[0]!;
    return {
      ...worst,
      risk: grants.length ? "high" : "no_warning_signs",
      summary: [...new Set(findings.map((f) => f.summary))].join(" "),
    };
  } catch {
    return unknown("This signature request could not be read, so what it can take is unknown. Do not sign it.");
  }
}

// A private key or recovery phrase. These must never be stored or repeated.
export function isSecret(text: string): boolean {
  const words = text.trim().split(/\s+/);
  return (
    /^(0x)?[0-9a-fA-F]{64}$/.test(text.trim()) ||
    ([12, 15, 18, 21, 24].includes(words.length) && words.every((w) => english.includes(w.toLowerCase())))
  );
}

// Takes whatever a person pastes.
export function explain(input: string, token: Token = {}): Finding {
  const text = input.trim();
  if (isSecret(text)) {
    return unknown("This looks like a private key or recovery phrase. Never share it with anyone, including this bot. If you already gave it to a website, move your funds to a new wallet now.");
  }
  if (text.startsWith("{")) {
    try {
      return explainTypedData(JSON.parse(text));
    } catch {
      return explainTypedData(null);
    }
  }
  return explainCalldata(text, token);
}
