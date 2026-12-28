import { test } from "node:test";
import assert from "node:assert/strict";
import { handle, type Update } from "../src/bot/handle.js";
import { investigate } from "../src/bot/investigate.js";
import { openStore } from "../src/bot/store.js";
import { familyOf, formatFamily } from "../src/family/tree.js";
import type { Case, Identifier, Risk } from "../src/schema.js";
import type { Sources } from "../src/scam/sources.js";

const key = "k".repeat(32);
const down = async (): Promise<never> => {
  throw new Error("down");
};
const sources: Sources = { visit: down, domainAgeDays: down, search: down, model: down };
let next = 0;

async function forward(store: ReturnType<typeof openStore>, chat: number, text: string) {
  const update = { update_id: ++next, message: { chat: { id: chat, type: "private" }, text, forward_origin: {} } } as Update;
  const opened = handle(update, store, key)!.check!;
  const done = await investigate(opened, store, sources, key);
  store.update(done.record);
  return done;
}

test("two test scams sharing a phone number are linked", async () => {
  const store = openStore(":memory:");
  const first = await forward(store, 1, "Pay a 5,000 registration fee to start. Send your BVN to 0803 123 4567.");
  assert.doesNotMatch(first.text, /Scam family/);
  // Another person, a different story, the same number written another way.
  const second = await forward(store, 2, "You won! Send your PIN on +234 803 123 4567 to claim the prize today only.");
  assert.match(second.text, /Scam family\n• Same phone number as 1 earlier risky case\.\nStrong match/);
  assert.ok(second.record.evidence.some((e) => e.kind === "past_case"), "and it counts towards the score");
  assert.ok(!second.text.includes(first.record.id), "nothing from the other person's case is shown");
  assert.doesNotMatch(JSON.stringify(store.riskyCases()), /123 ?4567/, "the number itself is never stored");
});

const made = (id: string, risk: Risk, identifiers: [Identifier["kind"], string][]): Case => ({
  id, status: "decided", createdAt: new Date().toISOString(),
  input: { type: "text", text: null, links: [], language: "en" },
  identifiers: identifiers.map(([kind, value]) => ({ kind, value })),
  evidence: [], screenshots: [], alerts: [],
  verdict: { risk, ruleScore: null, modelScore: null, reasons: [], checked: ["x"], nextSteps: ["y"], decidedAt: new Date().toISOString() },
});

test("says how strong a match is and how big the family is", () => {
  const a = made("a", "high", [["phone", "p"], ["wallet", "w"]]);
  const b = made("b", "high", [["wallet", "w"], ["bank_account", "acct"]]);
  const c = made("c", "suspicious", [["bank_account", "acct"]]);
  const family = familyOf(made("n", "high", [["phone", "p"]]), [a, b, c]);
  assert.deepEqual([family.links, family.strength, family.size], [[{ kind: "phone", cases: 1, strength: "strong" }], "strong", 3]);
  assert.match(formatFamily(family), /3 cases are connected/);

  const design = familyOf(made("n", "high", [["page_design", "d"]]), [made("d", "high", [["page_design", "d"]])]);
  assert.equal(design.strength, "weak");
  assert.match(formatFamily(design), /Weak match/);
});

test("ignores genuine cases and websites everyone shares", () => {
  const others = [made("g", "no_warning_signs", [["phone", "p"]]), made("s", "high", [["domain", "bit.ly"], ["domain", "forms.gle"]])];
  const family = familyOf(made("n", "high", [["phone", "p"], ["domain", "bit.ly"], ["domain", "forms.gle"]]), others);
  assert.deepEqual([family.links, formatFamily(family)], [[], ""]);
});

test("reads the number out of a WhatsApp link", () => {
  const store = openStore(":memory:");
  const link = "https://wa.me/2348031234567";
  const update = { update_id: ++next, message: { chat: { id: 9, type: "private" }, text: link, entities: [{ type: "url", offset: 0, length: link.length }] } } as Update;
  assert.ok(handle(update, store, key)!.check!.identifiers.some((i) => i.kind === "phone"));
});
