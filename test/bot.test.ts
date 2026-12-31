import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { handle, seen, PER_MINUTE, type Reply, type Update } from "../src/bot/handle.js";
import { cleanLink, hash, redact } from "../src/bot/redact.js";
import { createBot } from "../src/bot/server.js";
import { openStore } from "../src/bot/store.js";

const key = "k".repeat(32);
const secret = "s".repeat(32);
let next = 0;
const update = (chat: number, message: object): Update =>
  ({ update_id: ++next, message: { chat: { id: chat, type: "private" }, ...message } }) as Update;
const user = (chat: number) => hash(String(chat), key);

const store = openStore(":memory:");
const sent: Reply[] = [];
const bot = createBot({ store, secret, key, send: async (reply) => void sent.push(reply) });
let address: string;
before(async () => {
  await new Promise<void>((done) => bot.listen(0, "127.0.0.1", done));
  address = `http://127.0.0.1:${(bot.address() as AddressInfo).port}/telegram`;
});
after(() => {
  bot.close();
  store.close();
});

const post = (body: unknown, token?: string) =>
  fetch(address, {
    method: "POST",
    headers: token ? { "x-telegram-bot-api-secret-token": token } : {},
    body: JSON.stringify(body),
  });

test("rejects requests without Telegram's secret", async () => {
  for (const token of [undefined, "wrong", secret + "x"]) {
    assert.equal((await post(update(1, { text: "hi" }), token)).status, 401);
  }
  assert.equal(sent.length, 0);
  assert.equal(store.casesFor(user(1)).length, 0);
});

test("a forwarded message opens a case and gets a reply, once", async () => {
  const forwarded = update(2, { text: "You won! Call 0803 123 4567 and pay to 0123456789" });
  assert.equal((await post(forwarded, secret)).status, 200);
  assert.equal((await post(forwarded, secret)).status, 200);
  const [saved, ...others] = store.casesFor(user(2));
  assert.equal(others.length, 0);
  assert.equal(sent.length, 1);
  assert.ok(sent[0]!.text.includes(saved!.id));
  assert.equal(saved!.input.text, "You won! Call [number removed] and pay to [number removed]");
  assert.deepEqual(saved!.identifiers.map((i) => i.kind), ["phone", "bank_account"]);
});

test("accepts links, hidden links and screenshots", () => {
  const link = "http://bad.test/a?email=ada@example.com&id=7";
  handle(update(3, { text: link, entities: [{ type: "url", offset: 0, length: link.length }] }), store, key);
  handle(update(3, { text: "click here", entities: [{ type: "text_link", offset: 0, length: 10, url: "http://hidden.test" }] }), store, key);
  const photo = handle(update(3, { photo: [{ file_id: "small" }, { file_id: "big" }] }), store, key)!;
  assert.equal(photo.look?.fileId, "big");
  seen(photo.chatId, photo.look!, "Claim your prize now", store, key);
  const [first, second, third] = store.casesFor(user(3));
  assert.deepEqual([first!.input.type, first!.input.links], ["link", ["http://bad.test/a?email=removed&id=7"]]);
  assert.deepEqual(second!.input.links, ["http://hidden.test/"]);
  assert.equal(third!.input.type, "screenshot");
});

test("removes personal details but keeps prices", () => {
  const clean = redact("Pay 450,000 naira. Mail ada@example.com, your OTP is 482913, card 5399 8300 1234 5678", key);
  assert.equal(clean.text, "Pay 450,000 naira. Mail [email removed], your OTP is [removed], card [number removed]");
  assert.equal(cleanLink("javascript:alert(1)"), null);
  assert.equal(cleanLink("example.com/x"), "http://example.com/x");
});

test("does not save a recovery phrase", () => {
  const reply = handle(update(4, { text: "apple ".repeat(12) }), store, key);
  assert.match(reply!.text, /not saved/);
  assert.equal(store.casesFor(user(4)).length, 0);
});

test("limits floods, says so once, and still allows /forget", () => {
  const replies = Array.from({ length: PER_MINUTE + 3 }, () => handle(update(5, { text: "spam" }), store, key, 1_000_000));
  assert.match(replies[PER_MINUTE]!.text, /wait a minute/);
  assert.deepEqual(replies.slice(PER_MINUTE + 1), [null, null]);
  assert.equal(store.casesFor(user(5)).length, PER_MINUTE);
  assert.match(handle(update(5, { text: "/forget" }), store, key, 1_000_000)!.text, /Deleted 5 cases/);
  assert.equal(store.casesFor(user(5)).length, 0);
});

test("sends the verdict after the first reply, unless the case was deleted", async () => {
  const replies: string[] = [];
  let finish!: () => void;
  const gate = new Promise<void>((done) => (finish = done));
  const checking = createBot({
    store, secret, key,
    send: async (r) => void replies.push(r.text),
    investigate: async (record) => {
      if (record.input.text === "delete me") await gate;
      return { record: { ...record, status: "decided" }, text: `verdict for ${record.id}` };
    },
  });
  await new Promise<void>((done) => checking.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(checking.address() as AddressInfo).port}/telegram`;
  const say = async (chat: number, text: string) => {
    await fetch(url, { method: "POST", headers: { "x-telegram-bot-api-secret-token": secret }, body: JSON.stringify(update(chat, { text })) });
    await new Promise((done) => setTimeout(done, 50));
  };

  await say(7, "check me");
  assert.match(replies[1]!, /^verdict for case_/);
  assert.equal(store.casesFor(user(7))[0]!.status, "decided");

  await say(8, "delete me");
  await say(8, "/forget");
  finish();
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(replies.filter((r) => r.startsWith("verdict")).length, 1);
  checking.close();
});

test("shows the privacy notice and ignores groups", () => {
  assert.match(handle(update(6, { text: "/start" }), store, key)!.text, /\/forget/);
  const group = { update_id: ++next, message: { chat: { id: -9, type: "group" }, text: "hi" } };
  assert.equal(handle(group, store, key), null);
});
