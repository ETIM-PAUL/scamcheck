import { test } from "node:test";
import assert from "node:assert/strict";
import { handle, type Update } from "../src/bot/handle.js";
import { investigate } from "../src/bot/investigate.js";
import { openStore } from "../src/bot/store.js";
import type { Index } from "../src/family/similar.js";
import { formatNext, placeOf, PLAYBOOKS, seed } from "../src/scam/playbook.js";
import type { Sources } from "../src/scam/sources.js";

const key = "k".repeat(32);
const down = async (): Promise<never> => {
  throw new Error("down");
};
const sources: Sources = { visit: down, domainAgeDays: down, search: down, model: down };
let next = 0;

// Every message lands on the step the test names.
const at = (step: string, score = 0.9): Index => ({
  embed: async (texts) => texts.map(() => [1]),
  search: async (_, namespace) => (namespace === "playbooks" ? [{ id: `${step}:0`, score }] : []),
  save: async () => {},
  remove: async () => {},
});
const say = (chat: number, text: string) => ({ update_id: ++next, message: { chat: { id: chat, type: "private" }, text, forward_origin: {} } }) as Update;
async function forward(store: ReturnType<typeof openStore>, chat: number, text: string, index: Index) {
  const done = await investigate(handle(say(chat, text), store, key)!.check!, store, sources, key, index);
  store.update(done.record);
  return done;
}

const hook = "Hello, your CV was selected for a remote position in our company.";
const fee = "Pay a 5,000 registration fee to start. Send your BVN and OTP today.";

test("a risky message is placed in its scam, with what comes next", async () => {
  const store = openStore(":memory:");
  const { text, record } = await forward(store, 1, fee, at("job_fee:1"));
  assert.match(text, /step 2 of 4 in a fake job scam/);
  assert.match(text, /• Next, they may ask for your BVN[^\n]*\n• After that, they may invent another fee/);
  assert.match(text, /not a certainty/);
  const plain = await forward(openStore(":memory:"), 1, fee, at("job_fee:1", 0.1));
  assert.doesNotMatch(plain.text, /comes next/);
  assert.equal(record.verdict!.ruleScore, plain.record.verdict!.ruleScore, "the prediction adds no score");
});

test("an innocent looking first message is not called a scam, but is remembered", async () => {
  const store = openStore(":memory:");
  assert.doesNotMatch((await forward(store, 1, hook, at("job_fee:0"))).text, /comes next/);
  assert.match((await forward(store, 1, fee, at("job_fee:1"))).text, /You showed me step 1 earlier/);
  // Once one message was risky, a mild one from the same story is placed too.
  assert.match((await forward(store, 1, hook, at("job_fee:3"))).text, /step 4 of 4[\s\S]*step 1 and 2 earlier[\s\S]*recover your money/);
});

test("one person's messages never show in another's, and /forget clears them", async () => {
  const store = openStore(":memory:");
  await forward(store, 1, fee, at("job_fee:0"));
  assert.doesNotMatch((await forward(store, 2, fee, at("job_fee:1"))).text, /earlier, so/);
  handle(say(1, "/forget"), store, key);
  assert.doesNotMatch((await forward(store, 1, fee, at("job_fee:1"))).text, /earlier, so/);
});

test("ignores weak matches and steps that no longer exist", () => {
  assert.equal(placeOf([{ id: "job_fee:1:0", score: 0.2 }]), null);
  assert.deepEqual(placeOf([{ id: "gone:1:0", score: 0.9 }, { id: "job_fee:9:0", score: 0.9 }, { id: "parcel:2:1", score: 0.8 }]), { playbook: "parcel", step: 2 });
});

test("every example is saved once, and every step reads as a sentence", async () => {
  const ids: string[] = [];
  const total = await seed({ ...at("x:0"), save: async (items, namespace) => void (assert.equal(namespace, "playbooks"), ids.push(...items.map((i) => i.id))) });
  assert.equal(new Set(ids).size, total);
  for (const p of PLAYBOOKS) p.steps.forEach((_, step) => assert.match(formatNext({ playbook: p.id, step }), /where they [a-z]/));
});
