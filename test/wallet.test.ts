import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionData, maxUint160, maxUint256, parseAbi } from "viem";
import { explain } from "../src/wallet/explain.js";

const spender = "0x1111111111111111111111111111111111111111";
const other = "0x2222222222222222222222222222222222222222";
const usdc = { symbol: "USDC", decimals: 6 };

const call = (signature: string, args: unknown[]) => {
  const abi = parseAbi([`function ${signature}`] as string[]);
  return encodeFunctionData({ abi, args } as any);
};

test("explains an unlimited token approval", () => {
  // Written out by hand, so it does not depend on the library's encoder.
  const data = "0x095ea7b3" + "0".repeat(24) + "1".repeat(40) + "f".repeat(64);
  assert.deepEqual(explain(data, usdc), {
    action: "approval",
    risk: "high",
    who: spender,
    unlimited: true,
    summary: `This lets ${spender} take all of USDC in your wallet, including any you receive later, until you revoke it.`,
  });
});

test("states the amount of a limited approval, and spots a revoke", () => {
  assert.match(explain(call("approve(address,uint256)", [spender, 25_500_000n]), usdc).summary, /up to 25\.5 USDC/);
  assert.equal(explain(call("approve(address,uint256)", [spender, 0n]), usdc).action, "revoke");
});

test("does not guess between an NFT and an amount", () => {
  const finding = explain(call("approve(address,uint256)", [spender, 0n]));
  assert.equal(finding.action, "approval");
  assert.match(finding.summary, /NFT number 0/);
});

test("explains access to a whole NFT collection, and transfers", () => {
  const all = explain(call("setApprovalForAll(address,bool)", [spender, true]));
  assert.deepEqual([all.risk, all.unlimited], ["high", true]);
  assert.match(explain(call("transfer(address,uint256)", [other, 5_000_000n]), usdc).summary, /sends 5 USDC to 0x2222/);
});

test("explains signature requests", () => {
  const domain = { verifyingContract: other };
  const permit = explain(JSON.stringify({
    primaryType: "Permit", domain, message: { spender, value: maxUint256.toString(), deadline: "1" },
  }));
  assert.deepEqual([permit.risk, permit.unlimited, permit.who], ["high", true, spender]);

  const batch = explain(JSON.stringify({
    primaryType: "PermitBatch", domain,
    message: { spender, details: [{ token: other, amount: "10" }, { token: spender, amount: maxUint160.toString() }] },
  }));
  assert.equal(batch.unlimited, true);
  assert.match(batch.summary, /up to 10 .*take all of/);

  const move = explain(JSON.stringify({
    primaryType: "PermitTransferFrom", domain, message: { spender, permitted: { token: other, amount: "7" } },
  }));
  assert.deepEqual([move.action, move.risk], ["transfer", "high"]);
});

test("never treats what it cannot read as harmless", () => {
  for (const input of ["0xdeadbeef", "hello", "{not json", "{}", '{"primaryType":"Permit","domain":{},"message":{}}', call("approve(address,uint256)", [spender, 1n]).slice(0, 40)]) {
    assert.equal(explain(input).risk, "not_enough_information", input);
  }
});

test("warns without repeating a pasted key or phrase", () => {
  for (const secret of ["0x" + "ab".repeat(32), "apple ".repeat(12).trim()]) {
    const { summary } = explain(secret);
    assert.match(summary, /Never share it/);
    assert.ok(!summary.includes(secret));
  }
  assert.doesNotMatch(explain("can you check this link for our shop and tell the team today").summary, /recovery phrase/);
});
