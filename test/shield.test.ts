import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { handle, type Reply, type Update } from "../src/bot/handle.js";
import { createBot } from "../src/bot/server.js";
import { openStore } from "../src/bot/store.js";
import type { Case, Risk } from "../src/schema.js";

const key = "k".repeat(32);
const secret = "s".repeat(32);
const store = openStore(":memory:");
let next = 0;
let clock = Date.now();
const update = (chat: number, text: string, name = "Ada") =>
  ({ update_id: ++next, message: { chat: { id: chat, type: "private" }, text, from: { first_name: name } } }) as Update;
const say = (chat: number, text: string, name?: string) => handle(update(chat, text, name), store, key, (clock += 20_000), undefined, "test_bot")!;
const codeFrom = (reply: Reply) => /\/join (\w{8})/.exec(reply.text)![1]!;

const sent: { chatId: number; text: string }[] = [];
let risk: Risk = "high";
const bot = createBot({
  store, secret, key,
  send: async (r) => void sent.push({ chatId: r.chatId, text: r.text }),
  investigate: async (c: Case) => ({
    record: { ...c, status: "decided", verdict: { risk, ruleScore: 0, modelScore: 0, reasons: [], checked: ["x"], nextSteps: ["y"], decidedAt: c.createdAt } },
    text: "verdict",
  }),
});
let url: string;
before(async () => {
  await new Promise<void>((done) => bot.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${(bot.address() as AddressInfo).port}/telegram`;
});
after(() => {
  bot.close();
  store.close();
});

// Sends a suspicious message and returns what the other chat received.
async function forward(chat: number, other: number) {
  sent.length = 0;
  await fetch(url, { method: "POST", headers: { "x-telegram-bot-api-secret-token": secret }, body: JSON.stringify(update(chat, "Send your PIN to claim the prize, Chidi")) });
  await new Promise((done) => setTimeout(done, 50));
  return sent.filter((m) => m.chatId === other);
}

test("alerts start only after both people agree", async () => {
  const invite = say(1, "/family");
  assert.match(invite.text, /t\.me\/test_bot\?start=join_/);
  assert.deepEqual(await forward(1, 2), []);

  const join = say(2, `/join ${codeFrom(invite).toLowerCase()}`, "Bo <b>http://x.test</b>");
  assert.equal(join.notify!.chatId, 1);
  assert.doesNotMatch(join.notify!.text, /<|:\/\/|x\.test/);
  assert.deepEqual(await forward(1, 2), [], "joining is not enough");
  assert.match(say(3, `/join ${codeFrom(invite)}`).text, /does not work/, "one use only");

  assert.equal(say(1, "/accept").notify!.chatId, 2);
  for (const [from, to] of [[1, 2], [2, 1]] as const) {
    const [alert] = await forward(from, to);
    assert.match(alert!.text, /High risk/);
    assert.doesNotMatch(alert!.text, /PIN to claim|Chidi|case_/, "only the level");
  }
  risk = "no_warning_signs";
  assert.deepEqual(await forward(1, 2), []);
  risk = "high";
});

test("stops as soon as either person asks", async () => {
  const left = say(2, "/leave");
  assert.equal(left.notify!.chatId, 1);
  assert.deepEqual(await forward(1, 2), []);
  assert.deepEqual(await forward(2, 1), []);
});

test("refuses a declined, expired or own code, and /forget ends a pairing", async () => {
  const own = say(4, "/family");
  assert.match(say(4, `/join ${codeFrom(own)}`).text, /does not work/);
  say(5, `/start join_${codeFrom(own)}`);
  assert.match(say(4, "/decline").text, /Declined/);
  assert.match(say(4, "/accept").text, /no request/);

  const old = say(6, "/family");
  clock += 11 * 60_000;
  assert.match(say(7, `/join ${codeFrom(old)}`).text, /does not work/);

  say(9, `/join ${codeFrom(say(8, "/family"))}`);
  say(8, "/accept");
  assert.equal(say(9, "/forget").notify!.chatId, 8);
  assert.deepEqual(await forward(8, 9), []);
});
