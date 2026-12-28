import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { handle, type Update } from "../src/bot/handle.js";
import { AUTHORITIES, BANKS, CENTRAL_BANK } from "../src/bot/contacts.js";
import { saysTheyPaid, urgentSteps } from "../src/bot/paid.js";
import { createBot } from "../src/bot/server.js";
import { openStore } from "../src/bot/store.js";

const key = "k".repeat(32);
const store = openStore(":memory:");
let next = 0;
const say = (text: string, extra: object = {}) =>
  handle({ update_id: ++next, message: { chat: { id: 1, type: "private" }, text, ...extra } } as Update, store, key)!;

test("recognises someone saying they paid, in their own words", () => {
  for (const t of ["I already paid", "i have sent them the money", "I just transferred 20k", "I don pay", "I gave them my OTP", "I’ve been scammed", "I entered my card", "they scam me"]) {
    assert.ok(saysTheyPaid(t), t);
  }
  for (const t of ["Have you paid?", "I will pay tomorrow", "Pay 5,000 to start"]) assert.ok(!saysTheyPaid(t), t);
});

test("a forwarded message that says \"I have paid\" is checked, not treated as their own", () => {
  const reply = say("I have sent the money, release the goods now", { forward_origin: { type: "user" } });
  assert.ok(reply.check);
});

test("gives the right steps and a report to copy, without saving a case", () => {
  const before = store.casesFor(say("/bank").chatId.toString()).length;
  for (const [command, title] of [["/bank", "bank transfer"], ["/card", "card details"], ["/crypto", "wallet"], ["/password", "password, PIN"]] as const) {
    const reply = say(command);
    assert.match(reply.text, new RegExp(title));
    assert.match(reply.text, /Do not send any more money/);
    assert.match(reply.followUp!, /Subject: Urgent fraud report/);
    assert.equal(reply.check, undefined);
    assert.ok(reply.text.length < 4096 && reply.followUp!.length < 4096, "Telegram's message limit");
  }
  assert.equal(before, 0);
  assert.match(say("/paid").text, /\/bank[\s\S]*\/card[\s\S]*\/crypto[\s\S]*\/password/);
});

test("shows only the bank that was named", () => {
  const text = urgentSteps("bank", "I sent it from my Kuda account");
  assert.match(text, /fraud@kuda\.com/);
  assert.doesNotMatch(text, /OPay|Access Bank/);
});

test("contacts come only from official websites", () => {
  const official = ["kuda.com", "opayweb.com", "accessbankplc.com", "nccc.npf.gov.ng", "www.efcc.gov.ng", "www.cbn.gov.ng"];
  for (const c of [...BANKS, ...AUTHORITIES, CENTRAL_BANK]) assert.ok(official.includes(new URL(c.source).hostname), c.source);
  assert.doesNotMatch(readFileSync("src/bot/paid.ts", "utf8"), /\b0\d{9,}\b|@\w+\.\w{2,}/, "no contact written outside contacts.ts");
});

test("the steps arrive well within 5 seconds and are never rate limited", async () => {
  for (let i = 0; i < 40; i++) say("hello");
  const sent: string[] = [];
  const secret = "s".repeat(32);
  const bot = createBot({ store, secret, key, send: async (r) => void sent.push(r.text), investigate: () => new Promise(() => {}) });
  await new Promise<void>((done) => bot.listen(0, "127.0.0.1", done));
  const started = Date.now();
  await fetch(`http://127.0.0.1:${(bot.address() as AddressInfo).port}/telegram`, {
    method: "POST", headers: { "x-telegram-bot-api-secret-token": secret },
    body: JSON.stringify({ update_id: ++next, message: { chat: { id: 1, type: "private" }, text: "I already paid by bank transfer" } }),
  });
  while (sent.length < 2 && Date.now() - started < 5000) await new Promise((done) => setTimeout(done, 10));
  assert.equal(sent.length, 2);
  bot.close();
});
