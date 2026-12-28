import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { handle, type Update } from "../src/bot/handle.js";
import { hash } from "../src/bot/redact.js";
import { createBot } from "../src/bot/server.js";
import { openStore } from "../src/bot/store.js";
import { listableDomain } from "../src/naughty/entry.js";
import { naughtyPage } from "../src/naughty/page.js";
import type { Case, Evidence } from "../src/schema.js";

const key = "k".repeat(32);
const ADMIN = 100;
const store = openStore(":memory:", mkdtempSync(join(tmpdir(), "naughty-")));
let next = 0;
const say = (chat: number, text: string) =>
  handle({ update_id: ++next, message: { chat: { id: chat, type: "private" }, text } } as Update, store, key, Date.now() + next * 60_000, ADMIN)!;

const at = new Date().toISOString();
const evidence = (kind: Evidence["kind"], source: Evidence["source"], summary: string): Evidence => ({ id: summary.slice(0, 8), kind, source, summary, collectedAt: at });
const risky = (id: string, link: string): Case => ({
  id, status: "decided", createdAt: at,
  input: { type: "link", text: "Call Ada on [number removed]", links: [link], language: "en" },
  identifiers: [], screenshots: [], alerts: [],
  evidence: [
    evidence("page_request", "browser", "The page asks for a PIN."),
    evidence("web_result", "firecrawl", "Ada Obi was scammed by this site"),
    evidence("past_case", "database", "An earlier high risk case used the same details."),
  ],
  verdict: { risk: "high", ruleScore: 90, modelScore: 90, reasons: [{ text: "Ada is involved", evidenceIds: ["x"] }], checked: ["x"], nextSteps: ["y"], decidedAt: at },
});

const bot = createBot({ store, key, secret: "s".repeat(32), send: async () => {}, botName: "test_bot" });
let base: string;
before(async () => {
  store.save(hash("5", key), 5, null, risky("case_bad", "http://pay.gtbank-verify.test/login"));
  store.saveImages("case_bad", ["aGk="]);
  await new Promise<void>((done) => bot.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(bot.address() as AddressInfo).port}`;
});
after(() => {
  bot.close();
  store.close();
});
const page = async () => (await fetch(`${base}/naughty`)).text();

test("nothing is public until the reviewer approves it", async () => {
  assert.doesNotMatch(await page(), /gtbank/);
  // Anyone else typing the commands is treated as an ordinary message.
  assert.doesNotMatch(say(5, "/approve case_bad").text, /Listed/);
  assert.doesNotMatch(await page(), /gtbank/);

  const review = say(ADMIN, "/review");
  assert.match(review.text, /gtbank-verify\[\.\]test[\s\S]*asks for a PIN[\s\S]*\/approve case_bad/);
  assert.equal(review.photo, "aGk=");
  assert.match(say(ADMIN, "/approve case_bad").text, /Listed/);
});

test("an approved case appears with its evidence, and nothing personal", async () => {
  const html = await page();
  assert.match(html, /gtbank-verify\[\.\]test[\s\S]*Suspected[\s\S]*asks for a PIN[\s\S]*dispute_n_/i);
  assert.doesNotMatch(html, /Ada|number removed|earlier high risk|case_bad|href="http:\/\/pay/);
  const [entry] = store.listed();
  assert.equal((await fetch(`${base}/naughty/img/${entry!.id}.png`)).status, 200);
  assert.equal(say(ADMIN, "/review").text, "Nothing is waiting for review.");
});

test("stays listed after /forget, and can be disputed and removed", async () => {
  say(5, "/forget");
  assert.match(await page(), /gtbank-verify/);
  const [entry] = store.listed();
  assert.match(say(7, `/start dispute_${entry!.id}`).text, /followed by why/);
  const sent = say(7, `/dispute ${entry!.id} This is my real shop, call 08031234567`);
  assert.equal(sent.notify!.chatId, ADMIN);
  assert.doesNotMatch(sent.notify!.text, /08031234567/);
  assert.match(say(ADMIN, `/remove ${entry!.id}`).text, /Removed/);
  assert.doesNotMatch(await page(), /gtbank/);
  assert.equal((await fetch(`${base}/naughty/img/${entry!.id}.png`)).status, 404);
});

test("never lists official or shared websites, or anything below high risk", () => {
  for (const link of ["https://www.paypal.com/x", "https://forms.gle/abc", "https://docs.google.com/forms/d/1", "http://192.0.2.1/"]) {
    assert.equal(listableDomain(risky("c", link)), null, link);
  }
  assert.equal(listableDomain(risky("c", "https://bad-shop.netlify.app/")), "bad-shop.netlify.app");
  const low = risky("c", "http://odd.test/");
  low.verdict!.risk = "suspicious";
  assert.equal(listableDomain(low), null);
});

test("escapes everything it prints", () => {
  const html = naughtyPage([{ id: "n_1", domain: "a.test", signs: ["<script>alert(1)</script>"], firstSeen: at, approvedAt: at, image: false }], "b");
  assert.doesNotMatch(html, /<script>/);
});
