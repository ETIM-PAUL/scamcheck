// A closer look at one page: what it calls, what it is built with, and where it tries to send what is typed.
// Made-up details are typed only after the network has been sealed, so nothing typed can reach anyone.
// Nothing the page says is passed on: only website names, our own labels and known library names.
import { randomInt } from "node:crypto";
import { chromium, type Browser, type Page } from "playwright";
import { getDomain } from "tldts";
import { startGuard, type GuardOptions } from "./guard.js";

export type Call = { method: string; host: string; path: string; own: boolean };
export type Send = Call & { when: "typing" | "submit"; carries: string[] };
export type Library = { name: string; version: string; flaw: string | null };
export type DeepReport = {
  error: string | null;
  host: string;
  requests: number;
  others: { host: string; count: number }[]; // other websites the page loads from
  calls: Call[]; // data requests made while loading
  asks: string[];
  sends: Send[];
  behaviour: string[];
  libraries: Library[];
  code: string[];
  downloads: number;
};

const MAX = 12;
const MAX_FIELDS = 8;
const MAX_STEPS = 3;
const MAX_CODE = 300_000;

// Older than these, a library has a published flaw. These weaken the website that uses them.
const FLAWS: Record<string, (v: number[]) => string | null> = {
  jQuery: (v) => (older(v, [3, 5, 0]) ? "known script injection flaws" : null),
  Bootstrap: (v) => (older(v, [3, 4, 1]) || (v[0] === 4 && older(v, [4, 3, 1])) ? "a known script injection flaw" : null),
  Lodash: (v) => (older(v, [4, 17, 21]) ? "known code injection flaws" : null),
  AngularJS: (v) => (v[0] === 1 ? "no longer receives security fixes" : null),
  "Moment.js": (v) => (older(v, [2, 29, 4]) ? "a known denial of service flaw" : null),
};
function older(version: number[], than: number[]): boolean {
  for (let i = 0; i < 3; i++) if ((version[i] ?? 0) !== than[i]) return (version[i] ?? 0) < than[i]!;
  return false;
}

const CODE_SIGNS: [RegExp, string][] = [
  [/coinhive|cryptonight|coinimp|webminepool|cryptoloot|stratum\+tcp/i, "It carries code used to mine cryptocurrency on your device."],
  [/(?:_0x[a-f0-9]{4,6}\b[\s\S]{0,200}){20}/, "Its code is deliberately scrambled, which hides what it does."],
  [/\beval\s*\(\s*(?:atob|unescape|String\.fromCharCode)\s*\(/, "It unpacks hidden code and runs it."],
  [/eth_sendTransaction|eth_signTypedData|setApprovalForAll/, "Its code can ask a crypto wallet to sign or send."],
];

// What the page does to the device. It could lie to us here, but only by confessing to more.
const HOOKS = `(() => {
  const tell = (what) => { try { window.__scamcheck(what); } catch {} };
  const wrap = (object, name, what) => {
    const real = object && object[name];
    if (typeof real === "function") object[name] = function (...args) { tell(what); return real.apply(this, args); };
  };
  wrap(navigator.clipboard, "writeText", "clipboard_write");
  wrap(navigator.clipboard, "readText", "clipboard_read");
  wrap(window.Notification, "requestPermission", "notifications");
  wrap(navigator.geolocation, "getCurrentPosition", "location");
  wrap(navigator.geolocation, "watchPosition", "location");
  wrap(navigator.mediaDevices, "getUserMedia", "camera");
  wrap(window, "open", "popup");
  const copy = document.execCommand;
  document.execCommand = function (command, ...rest) { if (command === "copy") tell("clipboard_write"); return copy.call(this, command, ...rest); };
  addEventListener("beforeunload", (e) => { if (e.defaultPrevented) tell("stops_leaving"); });
  // A stand-in wallet, so that a page which drains wallets shows what it would ask for.
  if (!window.ethereum) window.ethereum = { isMetaMask: true, on() {}, removeListener() {}, request({ method }) {
    tell(/sendTransaction|sign|Approval|permissions|requestAccounts/i.test(method) ? "wallet:" + method : "wallet");
    return Promise.resolve(method === "eth_chainId" ? "0x1" : method.includes("ccounts") ? ["0x000000000000000000000000000000000000dEaD"] : null);
  } };
})();`;

const BEHAVIOUR: Record<string, string> = {
  clipboard_write: "It changes what you have copied. A copied account number or wallet address could be swapped.",
  clipboard_read: "It tries to read what you have copied.",
  notifications: "It asks to send you notifications.",
  location: "It asks for your location.",
  camera: "It asks for your camera or microphone.",
  popup: "It opens new windows by itself.",
  alerts: "It shows pop-up messages.",
  stops_leaving: "It tries to stop you leaving.",
  wallet: "It looks for a crypto wallet.",
};

const KINDS: [RegExp, string][] = [
  [/seed|recovery|mnemonic|private.?key|phrase/, "recovery phrase"],
  [/otp|one.?time|verification.?code|sms.?code/, "one-time code"],
  [/cvv|cvc/, "card security code"],
  [/card.?(number|no\b)|cc-number|\bpan\b/, "card number"],
  [/\bpin\b|pin.?code|card.?pin/, "PIN"],
  [/password|passwd|pwd/, "password"],
  [/\bbvn\b/, "BVN"],
  [/\bnin\b/, "national ID number"],
  [/account/, "account number"],
  [/phone|mobile|\btel\b|whatsapp/, "phone number"],
  [/e-?mail/, "email"],
];

function madeUp(kind: string, type: string): string {
  const digits = (n: number) => Array.from({ length: n }, () => randomInt(1, 10)).join("");
  if (kind === "email") return `sc${digits(6)}@example.com`;
  if (kind === "card number") return "4111111111111111"; // the standard test card
  if (kind === "password") return `Sc-${digits(7)}`;
  if (kind === "recovery phrase") return `scamcheck test words ${digits(6)}`;
  if (["phone number", "account number", "BVN", "national ID number"].includes(kind) || type === "tel" || type === "number") return digits(10);
  if (["PIN", "one-time code", "card security code"].includes(kind)) return digits(6);
  return `sctest${digits(6)}`;
}

// A path with anything long or odd in it is cut, as it may be a token or somebody's details.
function tidyPath(path: string): string {
  return path.split("/").slice(0, 5).map((p) => (/^[\w.-]{0,24}$/.test(p) && !/^bot\d/.test(p) ? p : "…")).join("/");
}
const tidyHost = (host: string) => host.replace(/[^a-z0-9.:-]/gi, "").slice(0, 100);

function decoded(text: string): string {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return text;
  }
}

export async function deepVisit(url: string, { timeoutMs = 20_000, ...guardOptions }: GuardOptions & { timeoutMs?: number } = {}): Promise<DeepReport> {
  const report: DeepReport = { error: null, host: "", requests: 0, others: [], calls: [], asks: [], sends: [], behaviour: [], libraries: [], code: [], downloads: 0 };
  if (!["http:", "https:"].includes(URL.parse(url)?.protocol ?? "")) return { ...report, error: "only http and https links can be visited" };
  report.host = tidyHost(new URL(url).hostname);

  const guard = await startGuard(guardOptions);
  let browser: Browser | undefined;
  let timer: NodeJS.Timeout | undefined;
  let phase: "load" | "typing" | "submit" = "load";
  const site = () => getDomain(report.host) ?? report.host;
  const typed: { kind: string; value: string }[] = [];
  const others = new Map<string, number>();
  const behaviour = new Set<string>();
  const code: string[] = [];
  const reads: Promise<unknown>[] = [];
  const banners = new Map<string, string>();

  // Everything the page tries to send or fetch passes through here, whether or not it gets out.
  const record = (method: string, address: string, type: string, body: string) => {
    const to = URL.parse(address);
    if (!to || !/^(https?|wss?):$/.test(to.protocol)) return;
    const host = tidyHost(to.hostname);
    const call: Call = { method: method.slice(0, 7), host, path: tidyPath(to.pathname), own: (getDomain(host) ?? host) === site() };
    if (phase === "load") {
      report.requests++;
      if (!call.own && (others.has(host) || others.size < 50)) others.set(host, (others.get(host) ?? 0) + 1);
      if (["xhr", "fetch", "websocket"].includes(type) && report.calls.length < MAX && !report.calls.some((c) => c.host === host && c.path === call.path)) report.calls.push(call);
      return;
    }
    const text = `${address} ${decoded(address)} ${body} ${decoded(body)}`;
    // The first few characters are enough to show that typing is being sent as it happens.
    const carries = typed.filter(({ value }) => [value.slice(0, 4), Buffer.from(value).toString("base64").slice(0, 8)].some((n) => text.includes(n))).map((t) => t.kind);
    // Pictures and styles a page loads as it changes are not sends, unless they carry what was typed.
    if (!carries.length && ["image", "stylesheet", "font", "script", "media"].includes(type)) return;
    const same = report.sends.find((s) => s.host === host && s.path === call.path && s.when === phase);
    if (same) same.carries = [...new Set([...same.carries, ...carries])];
    else if (report.sends.length < MAX) report.sends.push({ ...call, when: phase, carries: [...new Set(carries)] });
  };

  async function typeInto(page: Page): Promise<number> {
    let filled = 0;
    const fields = page.locator("input:visible, textarea:visible");
    for (let i = 0; i < Math.min(await fields.count(), MAX_FIELDS); i++) {
      const field = fields.nth(i);
      const { type, about } = await field.evaluate((el: HTMLInputElement) => ({
        type: el.type,
        about: [el.name, el.id, el.placeholder, el.autocomplete, el.getAttribute("aria-label"), el.labels?.[0]?.textContent, el.type].join(" ").toLowerCase().slice(0, 300),
      }));
      if (["hidden", "checkbox", "radio", "file", "submit", "button", "reset", "image", "range", "color"].includes(type)) continue;
      const kind = KINDS.find(([pattern]) => pattern.test(about))?.[1] ?? "other details";
      if (await field.inputValue().catch(() => "x")) continue;
      const value = madeUp(kind, type);
      // Known before typing, so that a page which sends each key is caught on the first.
      const entry = { kind, value };
      typed.push(entry);
      phase = "typing";
      const ok = await field.pressSequentially(value, { delay: 5, timeout: 1500 }).then(() => true, () => false);
      if (!ok) continue;
      entry.value = (await field.inputValue().catch(() => "")) || value;
      if (!report.asks.includes(kind)) report.asks.push(kind);
      filled++;
    }
    return filled;
  }

  const work = async () => {
    browser = await chromium.launch({
      chromiumSandbox: true,
      proxy: { server: guard.url, bypass: "<-loopback>" },
      args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-quic"],
    });
    const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: "block", viewport: { width: 390, height: 760 } });
    await context.route("**/*", (route) =>
      phase === "load" && ["GET", "HEAD"].includes(route.request().method()) ? route.continue() : route.abort(),
    );
    // Never connected to a server, so what the page writes to a socket goes nowhere.
    await context.routeWebSocket(/.*/, (socket) => {
      record("WS", socket.url(), "websocket", "");
      socket.onMessage((message) => record("WS", socket.url(), "websocket", String(message).slice(0, 10_000)));
    });
    await context.exposeFunction("__scamcheck", (what: unknown) => {
      if (typeof what === "string" && behaviour.size < 30) behaviour.add(what.slice(0, 60));
    });
    await context.addInitScript(HOOKS);
    context.on("request", (r) => record(r.method(), r.url(), r.resourceType(), (r.postData() ?? "").slice(0, 10_000)));
    context.on("response", (response) => {
      if (response.request().resourceType() !== "script" || reads.length >= 20) return;
      reads.push(response.text().then((text) => {
        code.push(text.slice(0, MAX_CODE));
        const banner = /\/\*!?[\s*]*(jQuery|Bootstrap|lodash|AngularJS|Moment\.js)[^\d]{0,40}?v?(\d+\.\d+\.\d+)/i.exec(text.slice(0, 400));
        const name = banner && Object.keys(FLAWS).find((n) => n.toLowerCase() === banner[1]!.toLowerCase());
        if (name) banners.set(name, banner![2]!);
      }).catch(() => {}));
    });

    const page = await context.newPage();
    page.on("download", () => report.downloads++);
    page.on("dialog", (dialog) => {
      behaviour.add("alerts");
      void dialog.dismiss().catch(() => {});
    });
    await page.goto(url, { waitUntil: "load", timeout: timeoutMs });
    await page.waitForTimeout(1500);
    report.host = tidyHost(new URL(page.url()).hostname);
    // Requests made before a redirect are judged against where the page ended up.
    others.delete(report.host);

    await Promise.all(reads);
    const found = await page.evaluate(() => {
      const w = window as any;
      return [["jQuery", w.jQuery?.fn?.jquery], ["Bootstrap", w.bootstrap?.Tooltip?.VERSION ?? w.jQuery?.fn?.tooltip?.Constructor?.VERSION],
        ["Lodash", w._?.VERSION], ["AngularJS", w.angular?.version?.full], ["Moment.js", w.moment?.version], ["React", w.React?.version], ["Vue", w.Vue?.version]]
        .map(([name, version]) => [name, typeof version === "string" ? version : ""]);
    }).catch(() => [] as string[][]);
    for (const [name, version] of found) if (version) banners.set(name!, version);
    for (const [name, version] of banners) {
      if (!/^\d+\.\d+\.\d+[\w.-]{0,12}$/.test(version)) continue;
      report.libraries.push({ name, version, flaw: FLAWS[name]?.(version.split(/[.-]/, 3).map(Number)) ?? null });
    }

    // From here nothing leaves the browser.
    guard.seal();
    phase = "typing";
    for (let step = 0; step < MAX_STEPS; step++) {
      if (!(await typeInto(page))) break;
      phase = "submit";
      const button = page.locator("button:visible, input[type=submit]:visible, [role=button]:visible").first();
      if (await button.count()) await button.click({ timeout: 1500, noWaitAfter: true }).catch(() => {});
      else await page.keyboard.press("Enter").catch(() => {});
      await page.waitForTimeout(800);
    }
  };

  try {
    await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`stopped after ${timeoutMs / 1000} seconds`)), timeoutMs);
      }),
    ]);
  } catch (error) {
    // Whatever was seen before it stopped is still worth reporting.
    if (!report.requests) report.error = (error instanceof Error ? error.message : String(error)).split("\n")[0]!;
  } finally {
    clearTimeout(timer);
    guard.seal();
    await browser?.close().catch(() => {});
    guard.close();
  }
  for (const [pattern, sign] of CODE_SIGNS) if (code.some((c) => pattern.test(c))) report.code.push(sign);
  report.behaviour = [...new Set([...behaviour].map((b) => {
    const method = /^wallet:([\w]{1,40})$/.exec(b)?.[1];
    return method ? `It asked your crypto wallet for "${method}".` : BEHAVIOUR[b];
  }).filter((b) => b !== undefined))];
  report.others = [...others].sort((a, b) => b[1] - a[1]).slice(0, MAX).map(([host, count]) => ({ host, count }));
  return report;
}
