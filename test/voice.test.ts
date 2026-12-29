import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { handle, heard, type Listen, type Reply, type Update } from "../src/bot/handle.js";
import { hash } from "../src/bot/redact.js";
import { createBot } from "../src/bot/server.js";
import { openStore } from "../src/bot/store.js";
import { transcribe } from "../src/bot/voice.js";

const key = "k".repeat(32);
const secret = "s".repeat(32);
let next = 0;
const update = (chat: number, message: object): Update =>
  ({ update_id: ++next, message: { chat: { id: chat, type: "private" }, ...message } }) as Update;
const user = (chat: number) => hash(String(chat), key);
const note = { voice: { file_id: "v1", mime_type: "audio/ogg", duration: 12 } };
const listen: Listen = { fileId: "v1", mimeType: "audio/ogg", language: "en", caption: "", forwarded: true };
const said = (text: string, confidence = 0.95) => ({ text, confidence });

test("a voice note is heard before any case is opened", () => {
  const store = openStore(":memory:");
  const reply = handle(update(1, note), store, key)!;
  assert.equal(reply.listen?.fileId, "v1");
  assert.equal(reply.listen?.language, "en");
  assert.equal(store.casesFor(user(1)).length, 0);
  // A recording forwarded from another app arrives as audio or as a file.
  assert.ok(handle(update(1, { audio: { file_id: "a1" } }), store, key)!.listen);
  assert.ok(handle(update(1, { document: { file_id: "d1", mime_type: "audio/ogg" } }), store, key)!.listen);
  assert.match(handle(update(1, { voice: { file_id: "v2", duration: 600 } }), store, key)!.text, /too long/);
  store.close();
});

test("the words are shown with personal details removed, then checked", () => {
  const store = openStore(":memory:");
  const reply = heard(2, listen, said("Send your OTP to 0803 123 4567 now"), store, key);
  assert.match(reply.text, /I heard: “Send your OTP to \[number removed\] now”/);
  assert.match(reply.text, /type what was said/);
  const [saved] = store.casesFor(user(2));
  assert.equal(saved!.input.type, "voice");
  assert.doesNotMatch(JSON.stringify(saved), /0803|4567/);
  assert.equal(reply.check?.id, saved!.id);
  store.close();
});

test("a website named aloud is opened like a link", () => {
  const store = openStore(":memory:");
  const reply = heard(6, listen, said("Someone sent me Getfreecoins.com, e.g. for a prize. Mail me@example.com"), store, key);
  assert.deepEqual(reply.check!.input.links, ["http://getfreecoins.com/"]);
  assert.equal(reply.check!.input.type, "voice");
  assert.match(reply.text, /Getfreecoins\[\.\]com/);
  store.close();
});

test("unclear, secret or missing words open no case", () => {
  const store = openStore(":memory:");
  for (const transcript of [null, said(""), said("mumble", 0.2), said("abandon ".repeat(11) + "about")]) {
    const reply = heard(3, listen, transcript, store, key);
    assert.equal(reply.check, undefined);
  }
  assert.equal(store.casesFor(user(3)).length, 0);
  // Someone speaking about their own payment gets urgent help.
  assert.match(heard(3, { ...listen, forwarded: false }, said("I have already sent the money from my bank"), store, key).text, /bank/i);
  store.close();
});

test("the language of voice notes can be changed and is forgotten on request", () => {
  const store = openStore(":memory:");
  assert.match(handle(update(4, { text: "/language" }), store, key)!.text, /as English/);
  assert.match(handle(update(4, { text: "/language Hausa" }), store, key)!.text, /as Hausa/);
  assert.equal(handle(update(4, note), store, key)!.listen?.language, "ha");
  handle(update(4, { text: "/forget" }), store, key);
  assert.equal(store.languageOf(user(4)), "en");
  store.close();
});

test("the bot listens, repeats the words and then checks them", async () => {
  const store = openStore(":memory:");
  const sent: Reply[] = [];
  const checked: string[] = [];
  let done: () => void;
  const finished = new Promise<void>((resolve) => (done = resolve));
  const bot = createBot({
    store,
    secret,
    key,
    send: async (reply) => void sent.push(reply),
    transcribe: async () => said("You won a prize, pay the fee today"),
    investigate: async (record) => {
      checked.push(record.input.text!);
      done();
      return { record, text: "verdict" };
    },
  });
  await new Promise<void>((resolve) => bot.listen(0, "127.0.0.1", resolve));
  await fetch(`http://127.0.0.1:${(bot.address() as AddressInfo).port}/telegram`, {
    method: "POST",
    headers: { "x-telegram-bot-api-secret-token": secret },
    body: JSON.stringify(update(5, note)),
  });
  await finished;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(checked, ["You won a prize, pay the fee today"]);
  assert.match(sent[1]!.text, /I heard/);
  assert.equal(sent.at(-1)!.text, "verdict");
  bot.close();
  store.close();
});

test("audio goes from the Telegram file connector to speech-to-text", async (t) => {
  const calls: string[] = [];
  const connections = [
    { provider: "custom_api", base_api_url: "https://api.telegram.org/file", gateway_base_url: "http://gw/files" },
    { provider: "custom_api", base_api_url: "https://api.telegram.org", gateway_base_url: "http://gw/bot" },
    { provider: "deepgram", gateway_base_url: "http://gw/dg" },
  ];
  t.mock.method(globalThis, "fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/gateway/list")) return Response.json({ connections });
    calls.push(url);
    if (url === "http://gw/bot/getFile") return Response.json({ ok: true, result: { file_path: "voice/file_1.oga" } });
    if (url === "http://gw/files/voice/file_1.oga") return new Response(new Uint8Array([1, 2, 3]));
    assert.equal((init!.headers as Record<string, string>)["content-type"], "audio/ogg");
    return Response.json({ results: { channels: [{ alternatives: [{ transcript: "hello", confidence: 0.9 }] }] } });
  });
  assert.deepEqual(await transcribe("v1", "audio/ogg", "yo"), { text: "hello", confidence: 0.9 });
  assert.equal(calls[2], "http://gw/dg/v1/listen?model=nova-3&language=yo&smart_format=true&mip_opt_out=true");
});
