import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { visit } from "../src/browser/visit.js";
import { createBot } from "../src/bot/server.js";
import { openStore } from "../src/bot/store.js";
import { recheck } from "../src/recheck/run.js";
import { snapshotOf } from "../src/recheck/snapshot.js";
import type { Case } from "../src/schema.js";
import type { Sources } from "../src/scam/sources.js";

const key = "k".repeat(32);
const DAY = 86_400_000;
const first = `<div class="card"><h1 class="title">You won a generator</h1><p>Claim your prize today by answering our short survey.</p></div>`;
const second = `<form class="pay"><h2 class="head">Delivery payment</h2><label>Card PIN <input class="box" name=pin></label></form>`;
let html = first;
const server = http.createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end(html));
let host: string;
before(async () => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  server.closeAllConnections();
});

// The real browser against a test site we can change.
const sources: Sources = {
  visit: async (url) => {
    const { shots, replay: _, ...result } = await visit(url, { allow: [host] });
    return { ...result, shots: shots.map((s) => ({ ...s, image: s.image.toString("base64") })) };
  },
  domainAgeDays: async () => null,
  search: async () => [],
  model: async () => ({ score: 50, reasons: [] }),
};

async function watchedCase(createdAt = Date.now()) {
  const store = openStore(":memory:");
  const record: Case = {
    id: "case_watch", status: "decided", createdAt: new Date(createdAt).toISOString(),
    input: { type: "link", text: null, links: [`http://${host}/`], language: "en" },
    identifiers: [], evidence: [], screenshots: [], alerts: [],
    verdict: { risk: "suspicious", ruleScore: 0, modelScore: 50, reasons: [], checked: ["AI review"], nextSteps: ["Take care."], decidedAt: new Date(createdAt).toISOString() },
  };
  store.save("u", 7, null, record);
  return store;
}

test("a changed test site triggers one alert, not repeats", async () => {
  html = first;
  const store = await watchedCase();
  const sent: string[] = [];
  const run = () => recheck({ store, sources, key, send: async (_chat, text) => void sent.push(text) });

  await run(); // first look: remembered, nothing to compare with
  await run();
  assert.equal(sent.length, 0);
  html = second;
  for (let i = 0; i < 3; i++) await run();
  assert.equal(sent.length, 1);
  assert.match(sent[0]!, /case_watch.*(stronger warning signs|has changed)/);
  html = first; // flipping back to a version already seen is not news
  await run();
  assert.equal(sent.length, 1);
  const [saved] = store.casesFor("u");
  assert.equal(saved!.alerts.length, 1);
  assert.ok(saved!.alerts[0]!.sentAt);
  assert.equal(saved!.verdict!.risk, "high"); // the new PIN box raised it
});

test("an alert that fails to send is retried, not duplicated", async () => {
  html = first;
  const store = await watchedCase();
  let broken = true;
  const sent: string[] = [];
  const run = () => recheck({ store, sources, key, send: async (_chat, text) => {
    if (broken) throw new Error("offline");
    sent.push(text);
  } });
  await run();
  html = second;
  await run();
  broken = false;
  await run();
  await run();
  assert.equal(sent.length, 1);
  assert.equal(store.casesFor("u")[0]!.alerts.length, 1);
});

test("stops after 14 days without a change, and /forget removes the watch", async () => {
  const store = await watchedCase(Date.now() - 15 * DAY);
  const done = await recheck({ store, sources, key, send: async () => {} });
  assert.deepEqual(done, { checked: 0, alerts: 0, closed: 1 });
  assert.equal(store.casesFor("u")[0]!.status, "closed");
  assert.equal(store.watched(10).length, 0);
});

test("notices a move to another website", () => {
  const look = (finalUrl: string) => snapshotOf({ url: finalUrl, finalUrl, redirects: [], title: "", text: "same words here", fields: [], design: [], shots: [], blocked: [], downloads: [], error: null });
  assert.equal(look("https://www.old.test/a").domain, "old.test");
  assert.equal(look("https://new.test/").domain, "new.test");
});

test("the recheck address needs its secret", async () => {
  const secret = "r".repeat(32);
  let runs = 0;
  const store = openStore(":memory:");
  const bot = createBot({ store, key, secret: "s".repeat(32), send: async () => {}, daily: { secret, run: async () => ({ runs: ++runs }) } });
  await new Promise<void>((done) => bot.listen(0, "127.0.0.1", done));
  const post = (authorization: string) => fetch(`http://127.0.0.1:${(bot.address() as AddressInfo).port}/recheck`, { method: "POST", headers: { authorization } });
  assert.equal((await post("Bearer wrong")).status, 401);
  assert.equal(runs, 0);
  assert.match(await (await post(`Bearer ${secret}`)).text(), /"runs":1/);
  bot.close();
});
