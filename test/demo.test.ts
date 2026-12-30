import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { handle, type Update } from "../src/bot/handle.js";
import { openStore } from "../src/bot/store.js";
import { visit } from "../src/browser/visit.js";
import { createDemoSite } from "../src/demo/site.js";
import { familyOf } from "../src/family/tree.js";
import { check, formatVerdict } from "../src/scam/check.js";

const key = "k".repeat(32);
const site = createDemoSite();
let host: string;
before(async () => {
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
  host = `127.0.0.1:${(site.address() as AddressInfo).port}`;
});
after(() => site.close());

test("both demo scams are caught from the pages alone, and linked", async () => {
  const store = openStore(":memory:");
  const decided = [];
  for (const [i, path] of ["/", "/gift"].entries()) {
    const link = `http://${host}${path}`;
    const update: Update = { update_id: i + 1, message: { chat: { id: i + 1, type: "private" }, text: link, entities: [{ type: "url", offset: 0, length: link.length }] } };
    const { record, visit: seen } = await check(handle(update, store, key)!.check!, {
      visit: async (url) => {
        const found = await visit(url, { allow: [host] });
        return { ...found, replay: found.replay?.toString("base64") ?? null, shots: found.shots.map((s) => ({ ...s, image: s.image.toString("base64") })) };
      },
      domainAgeDays: async () => null,
      search: async () => [],
      model: async () => ({ score: 0, reasons: [] }),
    }, { key });
    assert.equal(record.verdict!.risk, "high", path);
    assert.ok(seen!.shots.length >= 2, path);
    assert.ok(seen!.shots.some((s) => s.asks.includes("pin")), path);
    // The demo shows both of the newer tricks: the replay, and where details would go.
    assert.ok(seen!.replay, path);
    assert.match(formatVerdict(record), /Where your details would go:[\s\S]*Telegram bot/, path);
    assert.match(formatVerdict(record), /collect\[\.\]example\[\.\]net/, path);
    decided.push(record);
  }
  assert.ok(familyOf(decided[1]!, decided).links.some((l) => l.kind === "phone"));
  store.close();
});

test("the demo pages forbid sending anything", async () => {
  const res = await fetch(`http://${host}/confirm`);
  assert.match(res.headers.get("content-security-policy")!, /form-action 'none'/);
  assert.equal((await fetch(`http://${host}/confirm`, { method: "POST" })).status, 404);
});
