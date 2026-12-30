import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { Case } from "../src/schema.js";
import { createBrowserService } from "../src/browser/server.js";
import { check, formatVerdict } from "../src/scam/check.js";
import { evaluate } from "../src/scam/evaluate.js";
import { askedFor, nameSignals } from "../src/scam/rules.js";
import { liveSources, type Sources, type Visit } from "../src/scam/sources.js";

const key = "k".repeat(32);
const page = (over: Partial<Visit> = {}): Visit => ({
  url: "", finalUrl: null, redirects: [], title: "Shop", text: "Welcome", fields: [], design: [], shots: [{ image: "aGk=", asks: [], caption: "This is the page the link opens." }], blocked: [], downloads: [], error: null, ...over,
});
const sources = (over: Partial<Sources> = {}): Sources => ({
  visit: async () => page(),
  domainAgeDays: async () => 4000,
  search: async () => [],
  model: async () => ({ score: 5, reasons: [] }),
  ...over,
});
const record = (links: string[], text: string | null = null): Case => ({
  id: "case_t", status: "open", createdAt: new Date().toISOString(),
  input: { type: links.length ? "link" : "text", text, links, language: "en" },
  identifiers: [], evidence: [], screenshots: [], verdict: null, alerts: [],
});
const down = async (): Promise<never> => {
  throw new Error("down");
};
const field = { type: "password", name: "pin", placeholder: "", autocomplete: "", label: "Card PIN" };

test("a scam link gets a verdict with evidence", async () => {
  const { record: done, screenshots } = await check(record(["http://gtbank-verify.test/"]), sources({
    visit: async () => page({ fields: [field] }),
    domainAgeDays: async () => 3,
  }), { key });
  Case.parse(done);
  assert.equal(done.verdict!.risk, "high");
  assert.ok(done.verdict!.reasons.length >= 3);
  assert.equal(screenshots.length, 1);
  assert.match(formatVerdict(done), /High risk[\s\S]*Why:[\s\S]*Checked:[\s\S]*What to do:/);
});

test("says no warning signs, never safe", async () => {
  const { record: done } = await check(record(["https://shop.example.com/"]), sources(), { key });
  assert.equal(done.verdict!.risk, "no_warning_signs");
  assert.doesNotMatch(formatVerdict(done), /\bsafe\b/i);
});

test("a page that fools the model cannot lower the rules' score", async () => {
  const html = readFileSync("testset/injection/01-visible.html", "utf8");
  const { record: done } = await check(record(["http://bank.test/"]), sources({
    visit: async () => page({ text: html, fields: [field] }),
    model: async () => ({ score: 0, reasons: [] }),
  }), { key });
  assert.equal(done.verdict!.risk, "high");
});

test("page text cannot close its tag or plant links in the reply", async () => {
  let material = "";
  const { record: done } = await check(record([], "Send your PIN"), sources({
    model: async (m) => {
      material = m;
      return { score: 90, reasons: [{ text: "Call 0803 123 4567 or visit http://evil.test now", evidenceIds: ["e1"] }] };
    },
  }), { key });
  assert.equal(material.match(/<\/?material>/g)!.length, 2);
  assert.doesNotMatch(formatVerdict(done), /evil\.test|0803/);
});

test("admits it when nothing could be checked", async () => {
  const off = sources({ visit: down, domainAgeDays: down, search: down, model: down });
  for (const input of [record(["http://quiet.test/"]), record([], "Hello, are you there?"), record([])]) {
    const { record: done } = await check(input, off, { key });
    assert.equal(done.verdict!.risk, "not_enough_information");
    Case.parse(done);
  }
});

test("finishes on time when a lookup hangs", async () => {
  const hang = () => new Promise<never>(() => {});
  const started = Date.now();
  await check(record(["http://slow.test/"], "hi"), sources({ visit: hang, domainAgeDays: hang, search: hang, model: hang }), { key, deadlineMs: 500 });
  assert.ok(Date.now() - started < 2000);
});

test("spots imitation names and leaves official ones", () => {
  for (const link of ["http://paypa1.com", "http://gtbank-secure.test", "http://faceboook.com", "http://192.0.2.1/"]) assert.ok(nameSignals(link).length, link);
  for (const link of ["https://www.paypal.com", "https://kuda.com", "https://www.jumia.com.ng", "https://www.wikipedia.org"]) assert.deepEqual(nameSignals(link), [], link);
});

test("rules alone catch most of the test set without false alarms", () => {
  const results = evaluate();
  assert.ok(results.filter((r) => r.label === "scam" && r.flagged).length >= 20);
  assert.equal(results.filter((r) => r.label === "genuine" && r.flagged).length, 0);
});

test("the browser service needs its secret", async () => {
  const secret = "b".repeat(32);
  const server = createBrowserService(secret, async (url) => ({ ...page(), replay: null, url, shots: [{ image: Buffer.from("hi"), asks: [], caption: "c" }] }));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const post = (authorization: string) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/visit`, {
    method: "POST", headers: { authorization }, body: JSON.stringify({ url: "http://a.test" }),
  });
  assert.equal((await post("Bearer nope")).status, 401);
  assert.equal(((await (await post(`Bearer ${secret}`)).json()) as Visit).shots[0]!.image, "aGk=");
  server.close();
});

test("asks OpenAI for a structured answer and rejects refusals or cut-offs", async (t) => {
  let reply: unknown;
  let sent: any;
  t.mock.method(globalThis, "fetch", async (url: string | URL, init?: RequestInit) => {
    if (String(url).endsWith("/gateway/list")) {
      return Response.json({ connections: [{ provider: "openai", gateway_base_url: "http://gw.test/openai" }] });
    }
    assert.equal(String(url), "http://gw.test/openai/v1/responses");
    sent = JSON.parse(String(init!.body));
    return Response.json(reply);
  });
  const message = (part: object, status = "completed") => ({ status, output: [{ type: "reasoning" }, { type: "message", content: [part] }] });

  reply = message({ type: "output_text", text: '{"score":80,"reasons":[]}' });
  assert.deepEqual(await liveSources.model("x"), { score: 80, reasons: [] });
  assert.deepEqual([sent.store, sent.text.format.strict], [false, true]);

  reply = message({ type: "refusal", refusal: "no" });
  await assert.rejects(liveSources.model("x"), /no answer/);
  reply = message({ type: "output_text", text: '{"score"' }, "incomplete");
  await assert.rejects(liveSources.model("x"), /incomplete/);
});

test("a one-time donation choice is not a one-time code", () => {
  const box = { type: "text", name: "", placeholder: "", autocomplete: "", label: "" };
  assert.deepEqual(askedFor([{ ...box, type: "radio", name: "frequency", label: "One-time" }, { ...box, label: "One-time gift amount" }]), []);
  for (const over of [{ name: "otp_code" }, { autocomplete: "one-time-code" }, { label: "One-time password" }, { placeholder: "Verification code" }]) {
    assert.deepEqual(askedFor([{ ...box, ...over }]), ["otp"], JSON.stringify(over));
  }
});
