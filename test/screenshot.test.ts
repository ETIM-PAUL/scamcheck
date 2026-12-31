import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { handle, seen, type Look, type Reply, type Update } from "../src/bot/handle.js";
import { hash } from "../src/bot/redact.js";
import { readImage } from "../src/bot/screenshot.js";
import { createBot } from "../src/bot/server.js";
import { openStore } from "../src/bot/store.js";

const key = "k".repeat(32);
const secret = "s".repeat(32);
let next = 0;
const update = (chat: number, message: object): Update =>
  ({ update_id: ++next, message: { chat: { id: chat, type: "private" }, ...message } }) as Update;
const user = (chat: number) => hash(String(chat), key);
const photo = { photo: [{ file_id: "p1" }] };
const look: Look = { fileId: "p1", mimeType: "image/jpeg", caption: "", entities: [] };

test("a screenshot is read before any case is opened", () => {
  const store = openStore(":memory:");
  const reply = handle(update(1, photo), store, key)!;
  assert.equal(reply.look?.mimeType, "image/jpeg");
  assert.equal(store.casesFor(user(1)).length, 0);
  assert.equal(handle(update(1, { document: { file_id: "d1", mime_type: "image/png" } }), store, key)!.look?.mimeType, "image/png");
  assert.match(handle(update(1, { document: { file_id: "d2", mime_type: "image/heic" } }), store, key)!.text, /Send it as a photo/);
  store.close();
});

test("links in a screenshot are opened and personal details removed", () => {
  const store = openStore(":memory:");
  const words = "GTB: your account is blocked. Call 0803 123 4567 or visit gtb-verify.com/login?id=7. Mail help@example.com";
  const reply = seen(2, look, words, store, key);
  assert.deepEqual(reply.check!.input.links, ["http://gtb-verify.com/login?id=7"]);
  assert.equal(reply.check!.input.type, "screenshot");
  assert.match(reply.text, /I read this from your screenshot/);
  assert.match(reply.text, /gtb-verify\[\.\]com/);
  assert.doesNotMatch(reply.text + JSON.stringify(store.casesFor(user(2))), /0803|4567/);
  store.close();
});

test("a caption and its links are checked with the picture, or without it", () => {
  const store = openStore(":memory:");
  const caption = "is this real? https://first.com/a";
  const captioned = handle(update(3, { ...photo, caption, caption_entities: [{ type: "url", offset: 14, length: 19 }] }), store, key)!;
  const both = seen(3, captioned.look!, "Visit https://second.com now", store, key);
  assert.deepEqual(both.check!.input.links, ["https://first.com/a", "https://second.com/"]);
  const unread = seen(3, captioned.look!, null, store, key);
  assert.deepEqual(unread.check!.input.links, ["https://first.com/a"]);
  assert.match(unread.text, /could not read the picture/);
  store.close();
});

test("unread, empty or secret pictures open no case", () => {
  const store = openStore(":memory:");
  for (const words of [null, "", "abandon ".repeat(11) + "about"]) assert.equal(seen(4, look, words, store, key).check, undefined);
  assert.equal(store.casesFor(user(4)).length, 0);
  store.close();
});

test("the bot reads the picture, shows the words and then checks them", async () => {
  const store = openStore(":memory:");
  const sent: Reply[] = [];
  let done: () => void;
  const finished = new Promise<void>((resolve) => (done = resolve));
  const bot = createBot({
    store,
    secret,
    key,
    send: async (reply) => void sent.push(reply),
    readImage: async () => "You won a prize, pay the fee today",
    investigate: async (record) => {
      done();
      return { record, text: "verdict" };
    },
  });
  await new Promise<void>((resolve) => bot.listen(0, "127.0.0.1", resolve));
  await fetch(`http://127.0.0.1:${(bot.address() as AddressInfo).port}/telegram`, {
    method: "POST",
    headers: { "x-telegram-bot-api-secret-token": secret },
    body: JSON.stringify(update(5, photo)),
  });
  await finished;
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(sent[1]!.text, /pay the fee today/);
  assert.equal(sent.at(-1)!.text, "verdict");
  bot.close();
  store.close();
});

test("the picture goes from the Telegram file connector to the model", async (t) => {
  const connections = [
    { provider: "custom_api", base_api_url: "https://api.telegram.org/file", gateway_base_url: "http://gw/files" },
    { provider: "custom_api", base_api_url: "https://api.telegram.org", gateway_base_url: "http://gw/bot" },
    { provider: "openai", gateway_base_url: "http://gw/ai" },
  ];
  t.mock.method(globalThis, "fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/gateway/list")) return Response.json({ connections });
    if (url === "http://gw/bot/getFile") return Response.json({ ok: true, result: { file_path: "photos/file_1.jpg" } });
    if (url === "http://gw/files/photos/file_1.jpg") return new Response(new Uint8Array([1, 2, 3]));
    const body = JSON.parse(String(init!.body));
    assert.equal(body.store, false);
    assert.equal(body.input[1].content[0].image_url, "data:image/jpeg;base64,AQID");
    return Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: '{"text":"hello"}' }] }] });
  });
  assert.equal(await readImage("p1", "image/jpeg"), "hello");
});
