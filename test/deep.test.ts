import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { deepVisit } from "../src/browser/deep.js";
import { formatDeep } from "../src/bot/deep.js";
import { handle, type Update } from "../src/bot/handle.js";
import { openStore } from "../src/bot/store.js";

const received: string[] = []; // everything that reached the website
let site: http.Server;
let host: string;

// A page that tries every way of getting what is typed out.
const pages: Record<string, string> = {
  "/trap": `<script src="/lib.js"></script>
    <form action="/by-get" method="get"><label>Card PIN <input name="pin" id="pin" type="password"></label>
    <label>Email <input name="email" id="mail"></label><button>Verify</button></form>
    <script>
      fetch("/api/hello");
      const socket = new WebSocket("ws://" + location.host + "/socket");
      pin.addEventListener("input", () => {
        fetch("/by-key?v=" + pin.value);
        navigator.sendBeacon("/by-beacon", pin.value);
        new Image().src = "/by-image?v=" + btoa(pin.value);
        if (socket.readyState === 1) socket.send(pin.value);
      });
      document.querySelector("form").addEventListener("submit", () => {
        fetch("/by-post", { method: "POST", body: JSON.stringify({ mail: mail.value }) });
        window.open("/by-popup?v=" + mail.value);
        navigator.clipboard?.writeText("x");
        ethereum.request({ method: "eth_sendTransaction" });
      });
    </script>`,
};

before(async () => {
  site = http.createServer((req, res) => {
    received.push(`${req.method} ${req.url}`);
    if (req.url === "/lib.js") return void res.writeHead(200, { "content-type": "text/javascript" }).end("window.jQuery = { fn: { jquery: '1.8.0' } };");
    res.writeHead(200, { "content-type": "text/html" }).end(pages[req.url!.split("?")[0]!] ?? "");
  });
  site.on("upgrade", (req, socket) => {
    received.push(`UPGRADE ${req.url}`);
    socket.destroy();
  });
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
  host = `127.0.0.1:${(site.address() as AddressInfo).port}`;
});
after(() => {
  site.close();
  site.closeAllConnections();
});

test("nothing typed ever reaches the website, however it tries", async () => {
  const report = await deepVisit(`http://${host}/trap`, { allow: [host] });
  assert.equal(report.error, null);
  assert.deepEqual(received.filter((r) => !["GET /trap", "GET /lib.js", "GET /api/hello", "GET /favicon.ico"].includes(r)), []);

  assert.deepEqual(report.asks, ["PIN", "email"]);
  const typing = report.sends.filter((s) => s.when === "typing" && s.carries.includes("PIN")).map((s) => s.path);
  for (const path of ["/by-key", "/by-beacon", "/by-image", "/socket"]) assert.ok(typing.includes(path), path);
  assert.ok(report.sends.some((s) => s.when === "submit" && s.path === "/by-post" && s.carries.includes("email")));
  assert.ok(report.calls.some((c) => c.path === "/api/hello"));
  assert.deepEqual(report.libraries, [{ name: "jQuery", version: "1.8.0", flaw: "known script injection flaws" }]);
  assert.ok(report.behaviour.includes('It asked your crypto wallet for "eth_sendTransaction".'));

  const message = formatDeep(report);
  assert.match(message, /As you type, it tries to send your PIN to its own site\/by-key/);
  assert.match(message, /nothing was sent/);
  assert.match(message, /not proof that the link is safe/);
});

test("a page with nothing to type into is reported plainly, and private addresses stay closed", async () => {
  const blocked = await deepVisit("http://127.0.0.1:1/");
  assert.equal(blocked.asks.length, 0);
  assert.match(formatDeep(blocked), /could not open|nothing to type/);
});

test("/deep takes a link, or the last one sent", () => {
  const store = openStore(":memory:");
  const key = "k".repeat(32);
  const say = (text: string, id: number) => handle({ update_id: id, message: { chat: { id: 9, type: "private" }, text } } as Update, store, key)!;
  assert.match(say("/deep", 1).text, /followed by a link/);
  assert.equal(say("/deep bad-site.com/x", 2).deep, "http://bad-site.com/x");
  store.close();
});
