// Hostile pages, hostile messages and floods.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { ALL_PER_DAY, handle, type Reply, type Update } from "../src/bot/handle.js";
import { hash, redact } from "../src/bot/redact.js";
import { createBot } from "../src/bot/server.js";
import { openStore } from "../src/bot/store.js";
import { MAX_LISTED } from "../src/browser/guard.js";
import { visit } from "../src/browser/visit.js";
import { defangNames } from "../src/naughty/entry.js";
import { check } from "../src/scam/check.js";
import type { Sources } from "../src/scam/sources.js";

const key = "k".repeat(32);
const secret = "s".repeat(32);
let next = 0;
const update = (chat: number, text: string): Update => ({ update_id: ++next, message: { chat: { id: chat, type: "private" }, text } });

test("redirect loops, huge pages and request floods end in time with small results", async () => {
  const pages: Record<string, string> = {
    "/loop": "<script>location.href='/loop?'+Math.random()</script>",
    "/huge": "<body><script>document.body.textContent='A '.repeat(20e6)</script>",
    "/busy": "<script>setTimeout(()=>{for(;;);},100)</script>",
    "/flood": "<script>for(let i=0;i<3000;i++) new Image().src='http://10.0.0.1/'+i</script>",
  };
  const server = http.createServer((req, res) => {
    if (req.url === "/302") return void res.writeHead(302, { location: "/302" }).end();
    res.writeHead(200, { "content-type": "text/html" }).end(pages[req.url!.split("?")[0]!] ?? "");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const path of ["/302", ...Object.keys(pages)]) {
    const started = Date.now();
    const result = await visit(`http://${host}${path}`, { allow: [host], timeoutMs: 5000 });
    // Generous, because other test files run browsers at the same time. It must still end.
    assert.ok(Date.now() - started < 20_000, path);
    assert.ok(result.redirects.length <= MAX_LISTED && result.blocked.length <= MAX_LISTED, path);
    assert.ok(result.text.length <= 20_000, path);
  }
  server.close();
});

test("crafted text cannot stall the patterns", () => {
  const started = Date.now();
  for (const text of ["a".repeat(100_000), `a@${"a-".repeat(50_000)}`, "a.".repeat(50_000)]) redact(text, key);
  assert.ok(Date.now() - started < 1500);
});

test("many accounts together cannot pass the daily limit", () => {
  const store = openStore(":memory:");
  const now = Date.now();
  for (let i = 0; i < ALL_PER_DAY; i++) store.spend(now);
  const reply = handle(update(1, "You won a prize"), store, key, now)!;
  assert.equal(reply.check, undefined);
  assert.match(reply.text, /limit of checks/);
  // Urgent help is never held back.
  assert.match(handle(update(1, "/paid"), store, key, now)!.text, /bank/i);
  assert.ok(handle(update(2, "You won a prize"), store, key, now + 86_400_001)!.check);
  store.close();
});

test("a check that fails still ends with a warning", async () => {
  const store = openStore(":memory:");
  const sent: Reply[] = [];
  let done: () => void;
  const finished = new Promise<void>((resolve) => (done = resolve));
  const bot = createBot({
    store,
    secret,
    key,
    send: async (reply) => void (sent.push(reply), sent.length === 2 && done()),
    investigate: async () => {
      throw new Error("broken");
    },
  });
  await new Promise<void>((resolve) => bot.listen(0, "127.0.0.1", resolve));
  await fetch(`http://127.0.0.1:${(bot.address() as AddressInfo).port}/telegram`, {
    method: "POST",
    headers: { "x-telegram-bot-api-secret-token": secret },
    body: JSON.stringify(update(3, "You won a prize")),
  });
  await finished;
  assert.match(sent[1]!.text, /could not finish.*Do not pay/);
  bot.close();
  store.close();
});

test("a real helpline quoted by a scam does not mark later messages", async () => {
  const store = openStore(":memory:");
  const offline: Sources = {
    visit: async () => { throw new Error("none"); },
    domainAgeDays: async () => null,
    search: async () => [],
    model: async () => ({ score: 0, reasons: [] }),
  };
  const record = handle(update(4, "Access Bank care line 07003000000"), store, key)!.check!;
  const { record: decided } = await check(record, offline, { key, pastHighRisk: () => true });
  assert.ok(!decided.evidence.some((e) => e.kind === "past_case"));
  assert.equal(store.casesFor(hash("4", key)).length, 1);
  store.close();
});

test("website names in a warning cannot be tapped", () => {
  assert.equal(defangNames("It ends up on www.evil.com, e.g. now."), "It ends up on www[.]evil[.]com, e.g. now.");
});
