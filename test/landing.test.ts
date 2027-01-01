import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createBot } from "../src/bot/server.js";
import { openStore } from "../src/bot/store.js";
import { landingPage } from "../src/landing/page.js";

test("the front page and the list have their own addresses", async (t) => {
  const store = openStore(":memory:");
  const bot = createBot({ store, secret: "s".repeat(32), key: "k".repeat(32), send: async () => {}, botName: "my_bot" });
  await new Promise<void>((done) => bot.listen(0, "127.0.0.1", done));
  t.after(() => (bot.close(), store.close()));
  const get = async (path: string) => (await fetch(`http://127.0.0.1:${(bot.address() as AddressInfo).port}${path}`)).text();
  const front = await get("/");
  assert.match(front, /href="https:\/\/t\.me\/my_bot"/);
  assert.match(await get("/naughty"), /<h1>[^<]*The Naughty List/);
  // The page's security policy would block these.
  assert.doesNotMatch(front, /<script|<link|url\((?!#)|@import/);
  for (const [, id] of front.matchAll(/href="#(\w+)"/g)) assert.match(front, new RegExp(`id="${id}"`));
});

test("a bot name cannot add markup", () => {
  assert.doesNotMatch(landingPage('"><script>'), /<script/);
});
