import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { visit } from "../src/browser/visit.js";
import { openStore } from "../src/bot/store.js";

const sent: string[] = [];
const pages: Record<string, string> = {
  // Three steps: a link, then a button that reveals the next screen.
  "/steps": `<h1>You won</h1><a href="/verify">Claim now</a>`,
  "/verify": `<p>Verify it is you</p><label>Phone <input name=phone></label>
    <button type=button onclick="document.body.innerHTML='<label>Card PIN <input name=pin type=password></label><label>OTP <input name=otp></label>'">Continue</button>`,
  "/single": `<form method=post action=/steal><label>Card PIN <input name=pin type=password></label><button onclick="document.body.append(Math.random())">Verify</button></form>`,
  "/plain": `<p>Nothing to do here</p><button type=button onclick="document.body.innerHTML=1">Continue with Google</button>`,
  "/endless": `<a href="/endless?n=1" onclick="this.href='/endless?n='+Math.random()">Next</a><script>document.body.append(location.search)</script>`,
  "/stuck": `<p>Start</p><a href="/hang">Continue</a>`,
  "/hang": `<script>for (;;) {}</script>`,
};
const server = http.createServer((req, res) => {
  sent.push(`${req.method} ${req.url}`);
  res.writeHead(200, { "content-type": "text/html" }).end(pages[req.url!.split("?")[0]!] ?? "");
});
let host: string;
before(async () => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  server.closeAllConnections();
});
const open = (path: string, timeoutMs?: number) => visit(`http://${host}${path}`, { allow: [host], timeoutMs });

test("follows the steps and says what each one asks for", async () => {
  const { shots, fields, error } = await open("/steps");
  assert.equal(error, null);
  assert.deepEqual(shots.map((s) => s.caption), [
    "This is the page the link opens.",
    "This is what the next step shows.",
    "The next step asks for your PIN and one-time code, marked in red.",
  ]);
  assert.ok(fields.some((f) => f.name === "otp"), "later steps count as evidence");
});

test("a one-page trap gets a close up and nothing is submitted", async () => {
  const { shots } = await open("/single");
  assert.equal(shots.length, 2);
  assert.match(shots[1]!.caption, /^Close up: .*PIN/);
  assert.deepEqual(sent.filter((r) => r.includes("/steal")), []);
});

test("takes one picture when there is nothing more, and never more than four", async () => {
  assert.equal((await open("/plain")).shots.length, 1);
  assert.equal((await open("/endless")).shots.length, 4);
});

test("keeps what it saw when a later step hangs", async () => {
  const { shots, error } = await open("/stuck", 9000);
  assert.equal(error, null);
  assert.equal(shots.length, 1);
});

test("/forget removes the saved pictures", () => {
  const dir = mkdtempSync(join(tmpdir(), "scamcheck-"));
  const store = openStore(":memory:", dir);
  store.save("u", 1, null, {
    id: "case_pic", status: "open", createdAt: new Date().toISOString(),
    input: { type: "text", text: "x", links: [], language: "en" },
    identifiers: [], evidence: [], screenshots: [], verdict: null, alerts: [],
  });
  store.saveImages("case_pic", ["aGk="]);
  assert.ok(existsSync(join(dir, "case_pic", "1.png")));
  store.forget("u");
  assert.ok(!existsSync(join(dir, "case_pic")));
  store.close();
});
