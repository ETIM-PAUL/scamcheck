import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { isPublicAddress } from "../src/browser/guard.js";
import { visit } from "../src/browser/visit.js";

const seen: string[] = []; // requests the test site received
const secret: string[] = []; // requests that reached the private service: must stay empty

async function serve(handler: http.RequestListener) {
  const server = http.createServer(handler);
  server.on("upgrade", (req, socket) => {
    secret.push(`upgrade ${req.url}`);
    socket.destroy();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { server, port: (server.address() as AddressInfo).port };
}

let site: Awaited<ReturnType<typeof serve>>;
let internal: Awaited<ReturnType<typeof serve>>;
const pages: Record<string, () => string> = {};

before(async () => {
  internal = await serve((req, res) => {
    secret.push(req.url!);
    res.end("private");
  });
  site = await serve((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    const path = req.url!.split("?")[0]!;
    if (path === "/redirect") return void res.writeHead(302, { location: `http://127.0.0.1:${internal.port}/redirected` }).end();
    if (path === "/file") return void res.writeHead(200, { "content-disposition": "attachment; filename=a.apk" }).end("x");
    res.writeHead(200, { "content-type": "text/html" }).end(pages[path]?.() ?? "<title>Test</title>hello");
  });

  const private_ = () => `http://127.0.0.1:${internal.port}`;
  pages["/login"] = () => `<title>Sign in</title><form><label>PIN <input name=pin type=password></label></form>`;
  pages["/forms"] = () => `<title>Forms</title>
    <form id=post method=post action=/steal><input name=pin value=1234><button>go</button></form>
    <form id=get action=/steal><input name=pin value=1234><button>go</button></form>
    <script>
      for (const form of [post, get]) { form.querySelector("button").click(); form.requestSubmit(); form.submit(); }
      fetch("/steal", { method: "POST", body: "pin=1234" }).catch(() => {});
      navigator.sendBeacon("/steal", "pin=1234");
    </script>`;
  pages["/private"] = () => `<title>Private</title>
    <img src="${private_()}/img"><iframe src="${private_()}/frame"></iframe>
    <img src="http://localhost:${internal.port}/localhost"><img src="http://inside.test/dns">
    <img src="http://169.254.169.254/meta"><img src="http://[::1]:${internal.port}/v6">
    <script>
      fetch("${private_()}/fetch", { mode: "no-cors" }).catch(() => {});
      new WebSocket("ws://127.0.0.1:${internal.port}/socket");
      window.open("${private_()}/popup");
    </script>`;
  pages["/hang"] = () => `<script>for (;;) {}</script>`;
});

after(() => {
  site.server.close();
  internal.server.close();
});

const open = (path: string, timeoutMs?: number) =>
  visit(`http://127.0.0.1:${site.port}${path}`, {
    allow: [`127.0.0.1:${site.port}`],
    resolve: async () => ["10.0.0.5"],
    timeoutMs,
  });

test("private and reserved addresses are not public", () => {
  for (const a of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0",
    "::1", "::", "fe80::1", "fdaa::3", "::ffff:127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::"]) {
    assert.equal(isPublicAddress(a), false, a);
  }
  for (const a of ["1.1.1.1", "93.184.215.14", "2606:4700:4700::1111"]) assert.equal(isPublicAddress(a), true, a);
});

test("opens a test page and records what it asks for", async () => {
  const result = await open("/login");
  assert.equal(result.error, null);
  assert.equal(result.title, "Sign in");
  assert.deepEqual(result.fields.map((f) => [f.name, f.type]), [["pin", "password"]]);
  assert.ok(result.shots[0]!.image.length > 1000);
});

test("cannot submit forms", async () => {
  const result = await open("/forms");
  assert.equal(result.error, null);
  assert.equal(result.title, "Forms");
  assert.deepEqual(seen.filter((r) => r.includes("/steal")), []);
});

test("cannot reach private networks", async () => {
  const result = await open("/private");
  assert.equal(result.error, null);
  assert.ok(result.blocked.length >= 4, result.blocked.join(", "));
  assert.deepEqual(secret, []);
});

test("cannot reach private networks after a redirect", async () => {
  const result = await open("/redirect");
  assert.ok(result.blocked.includes(`127.0.0.1:${internal.port}`));
  assert.deepEqual(secret, []);
});

test("refuses a direct private link and non-web links", async () => {
  const direct = await visit(`http://127.0.0.1:${internal.port}/direct`);
  assert.deepEqual(direct.blocked.slice(0, 1), [`127.0.0.1:${internal.port}`]);
  assert.match((await visit("file:///etc/passwd")).error!, /only http/);
  assert.deepEqual(secret, []);
});

test("does not keep downloads", async () => {
  const result = await open("/file");
  assert.match(result.error!, /Download/i);
});

test("stops a page that never finishes", async () => {
  const started = Date.now();
  const result = await open("/hang", 5000);
  assert.match(result.error!, /stopped|Timeout/);
  assert.ok(Date.now() - started < 15_000);
});
