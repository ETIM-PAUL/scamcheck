import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle, type Update } from "../src/bot/handle.js";
import { openStore, type Store } from "../src/bot/store.js";
import { visit } from "../src/browser/visit.js";
import { box, type Drive } from "../src/campaign/box.js";
import { campaigns, type Ask } from "../src/campaign/commands.js";
import { createDemoSite, PAGES, PARCEL_PAGES } from "../src/demo/site.js";
import { tidy, type Index } from "../src/family/similar.js";
import { check } from "../src/scam/check.js";
import type { Sources, Visit } from "../src/scam/sources.js";

const key = "k".repeat(32);
const admin = 99;
let next = 0;

const page = (over: Partial<Visit>): Visit => ({
  url: "", finalUrl: null, redirects: [], title: "", text: "", design: [], shots: [], blocked: [], downloads: [], error: null, destinations: [],
  fields: ["pin", "otp", "cardnumber"].map((name) => ({ type: "text", name, placeholder: "", autocomplete: "", label: "" })),
  ...over,
} as Visit);

function setup(pages: Record<string, Partial<Visit>>) {
  const files = mkdtempSync(join(tmpdir(), "campaign-"));
  const store = openStore(":memory:", files);
  const visited: string[] = [];
  const sources: Sources = {
    visit: async (url) => (visited.push(url), page({ url, finalUrl: url, ...pages[new URL(url).hostname] })),
    domainAgeDays: async () => null,
    search: async () => [],
    model: async () => ({ score: 0, reasons: [] }),
  };
  const folders = new Map<string, string>();
  const saved = new Map<string, Buffer>();
  const drive: Drive = {
    folder: async (name, parent) => (folders.set(`${parent}/${name}`, `${parent}/${name}`), `${parent}/${name}`),
    put: async (name, data, folder) => void saved.set(`${folder}/${name}`, data),
  };
  let busy = 0;
  const lookups = { host: async () => (busy-- > 0 ? null : { name: "Example Host", email: "abuse@host.test" }), registrar: async (d: string) => ({ name: "Registrar", email: `abuse@${d}` }) };
  const run = (ask: Ask, index?: Index) => campaigns(ask, { store, sources, lookups, drive, key, index, waitMs: 1 });
  const say = (chat: number, text: string, link?: string) => handle({
    update_id: ++next, message: { chat: { id: chat, type: "private" }, text, ...(link && { entities: [{ type: "url", offset: text.indexOf(link), length: link.length }] }) },
  } as Update, store, key, Date.now(), admin)!;
  // Someone reports it, the reviewer approves it, and the evidence is collected.
  async function approve(link: string, index?: Index) {
    const { record } = await check(say(5, `Ada Obi sent me ${link}`, link).check!, sources, { key });
    store.update(record);
    const reply = say(admin, `/approve ${record.id}`);
    return (await run(reply.campaign!, index))[0]!;
  }
  return { store, visited, saved, failHost: (times: number) => void (busy = times), run, say, approve, done: () => (store.close(), rmSync(files, { recursive: true })) };
}

const shots = [{ image: Buffer.from("png").toString("base64"), caption: "x", asks: [] }] as unknown as Visit["shots"];
const phone = "Call 0803 123 4567";

test("links approved sites, drafts one report per company and packs the evidence", async () => {
  const t = setup({
    "bank-one.com": { text: phone, shots, replay: Buffer.from("mp4").toString("base64") },
    "parcel-two.com": { text: phone, shots },
    "other-three.com": { text: "Call 0805 555 5555" },
  });
  assert.match(await t.approve("https://bank-one.com/login?for=ada-obi#me"), /not linked/);
  await t.approve("https://other-three.com/");
  const found = await t.approve("https://parcel-two.com/");
  assert.match(found, /related to 1 other listed website\. They share the same phone number/);
  const id = /c_\w+/.exec(found)![0];

  const shown = (await t.run({ do: "show", arg: id })).join("\n");
  assert.match(shown, /To: Example Host, abuse@host\.test\n\nSubject: Abuse report: 2 suspected scam websites[\s\S]*bank-one\[\.\]com\/login[\s\S]*parcel-two\[\.\]com/);
  assert.doesNotMatch(shown, /other-three|https?:\/\/(bank|parcel)/);

  assert.match((await t.run({ do: "pack", arg: id }))[0]!, /8 files[\s\S]*app\.box\.com/);
  // A lookup that fails once is tried again. One that keeps failing is mentioned.
  t.failHost(1);
  assert.match((await t.run({ do: "pack", arg: id }))[0]!, /8 files/);
  t.failHost(99);
  assert.match((await t.run({ do: "pack", arg: id }))[0]!, /7 files[\s\S]*could not find an abuse contact for the web host of bank-one\[\.\]com/);
  t.failHost(0);
  await t.run({ do: "pack", arg: id });
  const top = `0/ScamCheck campaigns/${id}`;
  const manifest = JSON.parse(t.saved.get(`${top}/manifest.json`)!.toString());
  for (const f of manifest.files) assert.equal(createHash("sha256").update(t.saved.get(`${top}/${f.file}`)!).digest("hex"), f.sha256);
  assert.ok(t.saved.has(`${top}/sites/bank-one.com/replay.mp4`));
  // Nothing about the person who reported it, or their case, leaves with the evidence.
  const sent = [...t.saved].map(([name, data]) => name + data.toString()).join("\n") + JSON.stringify(t.store.sites());
  assert.doesNotMatch(sent, /ada.obi|for=|case_|803.?123.?4567/i);
  t.done();
});

test("only the reviewer can use the campaign commands", () => {
  const t = setup({});
  for (const command of ["/campaigns", "/campaign c_1", "/pack c_1"]) {
    assert.equal(t.say(5, command).campaign, undefined);
    assert.ok(t.say(admin, command).campaign);
  }
  t.done();
});

test("one weak sign is not enough, two are, and a shared host never is", async () => {
  const design = Array.from({ length: 12 }, (_, i) => `d${i}`);
  const text = "Pay the small redelivery fee today or your parcel goes back to the sender.";
  const removed: [string[], string | undefined][] = [];
  const pages: string[] = [];
  const index: Index = {
    embed: async (texts) => texts.map(() => [1]),
    search: async () => pages.map((id) => ({ id, score: 0.9 })),
    save: async (items, namespace) => (assert.equal(namespace, "pages"), void pages.push(...items.map((i) => i.id))),
    remove: async (ids, namespace) => void removed.push([ids, namespace]),
  };
  const sites = { "one-a.com": { design, text }, "two-b.com": { design, text } };
  const weak = setup(sites);
  await weak.approve("https://one-a.com/");
  assert.match(await weak.approve("https://two-b.com/"), /not linked/);
  weak.done();

  const t = setup(sites);
  await t.approve("https://one-a.com/", index);
  assert.match(await t.approve("https://two-b.com/", index), /the same page design, similar wording/);
  // Taking a site off the list takes it out of the campaign, the files and the index.
  const [first] = t.store.sites();
  t.say(admin, `/remove ${first!.id}`);
  assert.match((await t.run({ do: "list", arg: "" }, index))[0]!, /No listed websites/);
  assert.deepEqual(t.store.siteFiles(first!.id), []);
  await tidy(t.store, index);
  assert.deepEqual(removed, [[[first!.id], "pages"]]);
  t.done();
});

test("a site that will not open is tried again later", async () => {
  const pages: Record<string, Partial<Visit>> = { "gone-a.com": {} };
  const t = setup(pages);
  const { record } = await check(t.say(5, "https://gone-a.com/", "https://gone-a.com/").check!, { visit: async (url) => page({ url, finalUrl: url }), domainAgeDays: async () => null, search: async () => [], model: async () => ({ score: 90, reasons: [] }) }, { key });
  t.store.update(record);
  pages["gone-a.com"] = { error: "no answer" };
  assert.match((await t.run(t.say(admin, `/approve ${record.id}`).campaign!))[0]!, /could not open gone-a\[\.\]com/);
  pages["gone-a.com"] = {};
  await t.run({ do: "list", arg: "" });
  assert.equal(t.store.sites().length, 1);
  t.done();
});

test("reuses folders and skips files Box already has", async (m) => {
  const calls: string[] = [];
  const same = createHash("sha1").update("same").digest("hex");
  m.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.endsWith("/list")) return Response.json({ connections: [{ provider: "box", gateway_base_url: "http://gw" }] });
    calls.push(url);
    if (url.endsWith("/2.0/folders")) return Response.json({ context_info: { conflicts: [{ id: "7" }] } }, { status: 409 });
    if (url.endsWith("/upload/files/content")) return Response.json({ context_info: { conflicts: { id: "8", sha1: same } } }, { status: 409 });
    return Response.json({});
  });
  assert.equal(await box.folder("c_1", "0"), "7");
  await box.put("a.txt", Buffer.from("same"), "7");
  await box.put("a.txt", Buffer.from("changed"), "7");
  assert.deepEqual(calls, ["http://gw/2.0/folders", "http://gw/upload/files/content", "http://gw/upload/files/content", "http://gw/upload/files/8/content"]);
});

test("the two demo sites look different but are linked, and both are high risk", async () => {
  const servers = [PAGES, PARCEL_PAGES].map((pages) => createDemoSite(pages));
  const hosts = await Promise.all(servers.map((s) => new Promise<string>((done) => s.listen(0, "127.0.0.1", () => done(`127.0.0.1:${(s.address() as AddressInfo).port}`)))));
  const seen = await Promise.all(hosts.map((host) => visit(`http://${host}/`, { allow: [host] })));
  servers.forEach((s) => s.close());
  const store: Store = openStore(":memory:");
  const records = await Promise.all(seen.map(async (v, i) => {
    const link = `http://${hosts[i]}/`;
    const opened = handle({ update_id: ++next, message: { chat: { id: 1, type: "private" }, text: link, entities: [{ type: "url", offset: 0, length: link.length }] } } as Update, store, key)!.check!;
    return (await check(opened, { visit: async () => ({ ...v, replay: null, shots: [] }), domainAgeDays: async () => null, search: async () => [], model: async () => ({ score: 0, reasons: [] }) }, { key })).record;
  }));
  const value = (i: number, kind: string) => records[i]!.identifiers.find((x) => x.kind === kind)?.value;
  for (const r of records) assert.equal(r.verdict!.risk, "high");
  assert.equal(value(0, "phone"), value(1, "phone"));
  assert.notEqual(value(0, "page_design"), value(1, "page_design"));
  store.close();
});
