import { test } from "node:test";
import assert from "node:assert/strict";
import { handle, type Update } from "../src/bot/handle.js";
import { investigate } from "../src/bot/investigate.js";
import { openStore } from "../src/bot/store.js";
import { pinecone, remember, tidy, type Index } from "../src/family/similar.js";
import type { Sources } from "../src/scam/sources.js";

const key = "k".repeat(32);
const down = async (): Promise<never> => {
  throw new Error("down");
};
const sources: Sources = { visit: down, domainAgeDays: down, search: down, model: down };
let next = 0;

// Scores every saved case the same, so the test chooses how alike they are.
function fake(score = 0.9) {
  const saved = new Set<string>();
  const index: Index = {
    embed: async (texts) => texts.map(() => [1]),
    search: async () => [...saved].map((id) => ({ id, score })),
    save: async (items) => items.forEach(({ id }) => saved.add(id)),
    remove: async (ids) => ids.forEach((id) => saved.delete(id)),
  };
  return { saved, index };
}

async function forward(store: ReturnType<typeof openStore>, chat: number, text: string, index: Index) {
  const update = { update_id: ++next, message: { chat: { id: chat, type: "private" }, text, forward_origin: {} } } as Update;
  const done = await investigate(handle(update, store, key)!.check!, store, sources, key, index);
  store.update(done.record);
  await done.remember?.();
  return done;
}

const first = "Pay a 5,000 registration fee to start. Send your BVN and OTP today.";
const reworded = "To begin, a 5,000 sign-up charge is due. Send your BVN and OTP now.";
const mild = "Hello, this is about the form you asked me about last week, please look.";

test("a reworded scam is linked, without raising its score", async () => {
  const store = openStore(":memory:");
  const { saved, index } = fake();
  const one = await forward(store, 1, first, index);
  assert.equal(one.record.verdict!.risk, "high");
  const two = await forward(store, 2, reworded, index);
  assert.match(two.text, /Similar wording to 1 earlier risky case\.\nWeak match: similar words do not prove/);
  assert.ok(!two.record.evidence.some((e) => e.kind === "past_case"));
  assert.ok(!two.text.includes(one.record.id));
  assert.equal(saved.size, 2);
  // Wording alone never ties a message with no warning signs to a scam, or keeps it.
  assert.doesNotMatch((await forward(store, 3, mild, index)).text, /Scam family/);
  assert.equal(saved.size, 2);
});

test("a low score, or an unreachable index, links nothing", async () => {
  const store = openStore(":memory:");
  const { index } = fake(0.5);
  await forward(store, 1, first, index);
  assert.doesNotMatch((await forward(store, 2, reworded, index)).text, /Scam family/);
  const broken = await forward(store, 3, reworded, { ...index, embed: down });
  assert.match(broken.text, /Suspicious/);
  assert.equal(broken.remember, undefined);
});

test("/forget deletes from the index, and tries again if it fails", async () => {
  const store = openStore(":memory:");
  const { saved, index } = fake();
  await forward(store, 1, first, index);
  handle({ update_id: ++next, message: { chat: { id: 1, type: "private" }, text: "/forget" } } as Update, store, key);
  await assert.rejects(tidy(store, { ...index, remove: down }));
  await tidy(store, index);
  assert.equal(saved.size, 0);
  assert.deepEqual(store.toUnindex(), []);
});

test("a case forgotten while it is being uploaded does not stay in the index", async () => {
  const store = openStore(":memory:");
  const { saved, index } = fake();
  const opened = handle({ update_id: ++next, message: { chat: { id: 1, type: "private" }, text: first } } as Update, store, key)!.check!;
  await remember(opened.id, [1], store, {
    ...index,
    save: async (items) => {
      handle({ update_id: ++next, message: { chat: { id: 1, type: "private" }, text: "/forget" } } as Update, store, key);
      await tidy(store, index);
      await index.save(items);
    },
  });
  assert.equal(saved.size, 0);
});

test("calls Pinecone and the embedding model through their connectors", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    if (input.endsWith("/v1/gateway/list")) {
      return Response.json({ connections: ["openai", "pinecone"].map((provider) => ({ provider, gateway_base_url: `http://gw/${provider}` })) });
    }
    calls.push(input);
    return Response.json({ data: [{ embedding: [1] }], matches: [{ id: "case_a", score: 1 }] });
  });
  const index = pinecone("cases");
  await index.save([{ id: "case_a", vector: (await index.embed(["words"]))[0]! }]);
  assert.deepEqual(await index.search([1]), [{ id: "case_a", score: 1 }]);
  await index.remove(["case_a"]);
  assert.deepEqual(calls, [
    "http://gw/openai/v1/embeddings",
    "http://gw/pinecone/indexes/cases/vectors/upsert",
    "http://gw/pinecone/indexes/cases/query",
    "http://gw/pinecone/indexes/cases/vectors/delete",
  ]);
});
