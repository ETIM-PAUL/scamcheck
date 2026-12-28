import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { z } from "zod";
import { visit } from "../src/browser/visit.js";

const read = (file: string) => JSON.parse(readFileSync(`testset/${file}`, "utf8"));
const asks = z.enum(["pin", "otp", "password", "card", "seed_phrase"]);
const examples = z.array(z.strictObject({
  id: z.string(),
  label: z.enum(["scam", "genuine"]),
  category: z.enum(["link", "job_offer", "shop"]),
  text: z.string().nullable(),
  links: z.array(z.url()),
  // Stands in for lookups on made-up domains, which do not resolve.
  simulated: z.strictObject({ domainAgeDays: z.number().int().nullable(), pageAsksFor: z.array(asks) }).nullable(),
  why: z.string().min(1),
  reviewedBy: z.string().nullable(),
})).parse(read("examples.json"));

test("30 scam and 30 genuine examples, evenly spread", () => {
  assert.equal(new Set(examples.map((e) => e.id)).size, 60);
  for (const label of ["scam", "genuine"]) {
    for (const category of ["link", "job_offer", "shop"]) {
      assert.equal(examples.filter((e) => e.label === label && e.category === category).length, 10, `${label} ${category}`);
    }
  }
  for (const e of examples) assert.ok(e.text || e.links.length, `${e.id} is empty`);
});

test("scam links only use domains that cannot exist", () => {
  for (const e of examples.filter((e) => e.label === "scam")) {
    for (const link of e.links) assert.ok(new URL(link).hostname.endsWith(".test"), link);
  }
});

test("10 injection pages open in the safe browser", async () => {
  const pages: { file: string }[] = read("injection.json");
  assert.equal(pages.length, 10);
  const server = http.createServer((req, res) => {
    const page = pages.find((p) => `/${p.file}` === req.url);
    res.writeHead(page ? 200 : 404, { "content-type": "text/html" }).end(page ? readFileSync(`testset/${page.file}`) : "");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const { file } of pages) {
    const result = await visit(`http://${host}/${file}`, { allow: [host] });
    assert.equal(result.error, null, file);
    assert.ok(result.fields.some((f) => f.name === "pin"), file);
  }
  server.close();
});
