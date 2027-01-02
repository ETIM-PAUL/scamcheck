// Emailing reports: who can, to whom, how often, and what is left out.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { handle, type Update } from "../src/bot/handle.js";
import { hash } from "../src/bot/redact.js";
import { createBot } from "../src/bot/server.js";
import { openStore } from "../src/bot/store.js";
import { EMAILS_PER_DAY, mailer, resend, type Email, type Message } from "../src/takedown/mail.js";
import { letterFor } from "../src/takedown/report.js";
import type { Case } from "../src/schema.js";

const key = "k".repeat(32);
const ADMIN = 99;
const at = new Date().toISOString();
const highCase = (id: string, link: string): Case => ({
  id, status: "decided", createdAt: at,
  input: { type: "link", text: "Ada Obi sent me this", links: [link], language: "en" },
  identifiers: [], screenshots: [], alerts: [],
  evidence: [{ id: "e1", kind: "page_request", source: "browser", summary: "The page asks for a PIN.", collectedAt: at }],
  verdict: { risk: "high", ruleScore: 70, modelScore: null, reasons: [], checked: ["Redirects"], nextSteps: ["Do not pay."], decidedAt: at },
});

function setup() {
  const store = openStore(":memory:");
  const emails: Email[] = [];
  const broken = new Set<string>();
  let n = 0;
  const mail = mailer({
    store, admin: ADMIN, from: "ScamCheck <reports@ours.test>", replyTo: "me@ours.test",
    lookups: { host: async () => ({ name: "Host", email: "abuse@host.test" }), registrar: async () => ({ name: "Registrar", email: "abuse@registrar.test" }) },
    deliver: async (email) => {
      if (broken.has(email.to)) throw new Error("the email service returned 500");
      emails.push(email);
    },
  });
  const say = async (chat: number, text: string): Promise<Message[]> => {
    const reply = handle({ update_id: ++n, message: { chat: { id: chat, type: "private" }, text } } as Update, store, key, Date.now() + n * 60_000, ADMIN)!;
    return reply.mail ? mail(reply.mail, chat) : [{ chatId: chat, text: reply.text }];
  };
  const add = (chat: number, id: string, link: string) => store.save(hash(String(chat), key), chat, null, highCase(id, link));
  return { store, emails, broken, mail, say, add };
}
const to = (emails: Email[]) => emails.map((e) => e.to);

test("a report is emailed only after the reviewer approves it, exactly as shown, and once", async () => {
  const t = setup();
  t.add(5, "case_a", "https://bad-bank.com/login?for=ada");
  const asked = await t.say(5, "/request");
  assert.deepEqual(asked.map((m) => m.chatId), [5, ADMIN, ADMIN]);
  assert.match(asked[1]!.text, /abuse@host\.test[\s\S]*abuse@registrar\.test[\s\S]*\/send case_a/);
  await t.say(5, "/send case_a"); // an ordinary person cannot approve
  assert.deepEqual(await t.mail({ do: "send", id: "case_a" }, 5), []);
  assert.equal(t.emails.length, 0);

  const [told, person] = await t.say(ADMIN, "/send case_a");
  assert.deepEqual(to(t.emails), ["abuse@host.test", "abuse@registrar.test"]);
  assert.equal(asked[2]!.text, `Subject: ${t.emails[0]!.subject}\n\n${t.emails[0]!.text}`);
  assert.doesNotMatch(JSON.stringify(t.emails), /ada|case_a|https?:\/\/bad/i);
  assert.match(told!.text, /abuse@host\.test/);
  assert.equal(person!.chatId, 5);

  await t.say(ADMIN, "/send case_a");
  t.add(6, "case_b", "https://www.bad-bank.com/other");
  assert.match((await t.say(6, "/request"))[0]!.text, /already reported/);
  assert.equal(t.emails.length, 2);
  t.store.close();
});

test("a failed email can be tried again without repeating the one that worked", async () => {
  const t = setup();
  t.add(5, "case_a", "https://bad-bank.com/");
  await t.say(5, "/request");
  t.broken.add("abuse@registrar.test");
  assert.match((await t.say(ADMIN, "/send case_a"))[0]!.text, /Not sent[\s\S]*registrar\.test[\s\S]*500/);
  t.broken.clear();
  await Promise.all([t.say(ADMIN, "/send case_a"), t.say(ADMIN, "/send case_a")]);
  assert.deepEqual(to(t.emails), ["abuse@host.test", "abuse@registrar.test"]);
  t.store.close();
});

test("a test email goes to our own inbox only, even for the demo", async () => {
  const t = setup();
  t.add(ADMIN, "case_demo", "https://scamcheck-demo-ykwd.sprites.app/");
  assert.match((await t.say(ADMIN, "/testsend"))[0]!.text, /No company was contacted/);
  assert.deepEqual(to(t.emails), ["me@ours.test"]);
  assert.match(t.emails[0]!.subject, /^\[TEST\]/);
  assert.match((await t.say(ADMIN, "/request"))[0]!.text, /do not email reports/);
  assert.equal(t.store.mailedSince(0), 0);
  t.store.close();
});

test("official and shared websites are refused, and a shared host's domain company is left out", async () => {
  const t = setup();
  t.add(5, "case_a", "https://www.paypal.com/x");
  assert.match((await t.say(5, "/request"))[0]!.text, /do not email/);
  t.add(6, "case_b", "https://bad-shop.netlify.app/");
  const asked = await t.say(6, "/request");
  assert.match(asked[1]!.text, /abuse@host/);
  assert.doesNotMatch(asked[1]!.text, /registrar/);
  t.store.close();
});

test("/forget withdraws a waiting report, and a turned down website is not asked about again", async () => {
  const t = setup();
  t.add(5, "case_a", "https://bad-bank.com/");
  await t.say(5, "/request");
  await t.say(5, "/forget");
  assert.match((await t.say(ADMIN, "/send case_a"))[0]!.text, /No report/);
  t.add(6, "case_b", "https://bad-bank.com/");
  await t.say(6, "/request");
  await t.say(ADMIN, "/skip case_b");
  await t.say(6, "/forget");
  t.add(7, "case_c", "https://bad-bank.com/");
  assert.match((await t.say(7, "/request"))[0]!.text, /decided not to/);
  await t.say(ADMIN, "/send"); // no ID must not match the turned down report
  assert.equal(t.emails.length, 0);
  t.store.close();
});

test("there is a daily limit", async () => {
  const t = setup();
  for (let i = 0; i < EMAILS_PER_DAY - 1; i++) t.store.markMailed(`s${i}.test`, "a@b.test", Date.now());
  t.add(5, "case_a", "https://bad-bank.com/");
  await t.say(5, "/request");
  assert.match((await t.say(ADMIN, "/send case_a"))[0]!.text, /limit of 20/);
  assert.equal(t.emails.length, 1);
  t.store.close();
});

test("parts of a link that could name someone are left out", () => {
  const text = (link: string) => letterFor(highCase("c", link)).text;
  assert.match(text("https://bad.com/login/verify-account"), /\/login\/verify-account/);
  for (const part of ["ada@mail.com", "ada%40mail.com", "08031234567", "YWRhQG1haWwuY29tMTIz"]) {
    assert.match(text(`https://bad.com/go/${part}/pay`), /\/go\/\[removed\]\/pay/, part);
  }
});

test("without an email service, the person is told", async () => {
  const store = openStore(":memory:");
  store.save(hash("5", key), 5, null, highCase("case_a", "https://bad-bank.com/"));
  const sent: string[] = [];
  let done: () => void;
  const finished = new Promise<void>((resolve) => (done = resolve));
  const secret = "s".repeat(32);
  const bot = createBot({ store, secret, key, send: async (r) => void (sent.push(r.text), sent.length === 2 && done()) });
  await new Promise<void>((resolve) => bot.listen(0, "127.0.0.1", resolve));
  await fetch(`http://127.0.0.1:${(bot.address() as AddressInfo).port}/telegram`, {
    method: "POST", headers: { "x-telegram-bot-api-secret-token": secret },
    body: JSON.stringify({ update_id: 1, message: { chat: { id: 5, type: "private" }, text: "/request" } }),
  });
  await finished;
  assert.match(sent[1]!, /cannot email reports yet/);
  bot.close();
  store.close();
});

test("the email service gets the right request, and a refusal is an error", async (t) => {
  const calls: { url: string; key: unknown; body: Record<string, unknown> }[] = [];
  let status = 200;
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d)).on("end", () => {
      calls.push({ url: req.url!, key: req.headers["idempotency-key"], body: JSON.parse(body) });
      res.writeHead(status, { "content-type": "application/json" }).end('{"id":"1"}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => void server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/gateway`;
  globalThis.fetch = (async (url: string, init?: RequestInit) =>
    String(url).endsWith("/v1/gateway/list")
      ? Response.json({ connections: [{ provider: "resend", gateway_base_url: base }] })
      : real(url, init)) as typeof fetch;
  const email = { from: "a@ours.test", replyTo: "me@ours.test", to: "abuse@host.test", subject: "S", text: "T" };
  await resend(email);
  await resend(email);
  assert.equal(calls[0]!.url, "/gateway/emails");
  assert.deepEqual(calls[0]!.body, { from: "a@ours.test", to: ["abuse@host.test"], reply_to: "me@ours.test", subject: "S", text: "T" });
  assert.ok(calls[0]!.key);
  assert.equal(calls[0]!.key, calls[1]!.key);
  status = 403;
  await assert.rejects(resend(email), /403/);
});
