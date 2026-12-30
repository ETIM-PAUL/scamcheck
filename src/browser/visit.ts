// Visit one link in a throwaway browser. It may click to the next step, but never types or sends.
// Everything returned comes from the page and is untrusted.
import { chromium, type Browser } from "playwright";
import { MAX_LISTED, startGuard, type GuardOptions } from "./guard.js";
import { showTheTrap, type Shot } from "./trap.js";
import { findDestinations, MAX_SCRIPT, MAX_SCRIPTS, type Clues, type Destination } from "./destinations.js";
import { makeReplay, type Frame } from "./replay.js";

export type Field = { type: string; name: string; placeholder: string; autocomplete: string; label: string };

export type VisitResult = {
  url: string;
  finalUrl: string | null;
  redirects: string[];
  title: string;
  text: string;
  fields: Field[];
  design: string[]; // which elements and styles the first page is built from
  shots: Shot[];
  blocked: string[];
  downloads: string[];
  error: string | null;
  status?: number | null; // what the server answered for the first page
  destinations?: Destination[]; // where typed details would be sent
  replay?: Buffer | null; // a video of the steps, when the page asks for something
};

export type VisitOptions = GuardOptions & { timeoutMs?: number };

export async function visit(url: string, { timeoutMs = 30_000, ...guardOptions }: VisitOptions = {}): Promise<VisitResult> {
  const result: VisitResult = {
    url, finalUrl: null, redirects: [], title: "", text: "", fields: [], design: [],
    shots: [], blocked: [], downloads: [], error: null, status: null, destinations: [], replay: null,
  };
  if (!["http:", "https:"].includes(URL.parse(url)?.protocol ?? "")) {
    return { ...result, error: "only http and https links can be visited" };
  }

  const guard = await startGuard(guardOptions);
  result.blocked = guard.blocked;
  let browser: Browser | undefined;
  let timer: NodeJS.Timeout | undefined;
  const frames: Frame[] = [];
  const clues: Clues = { actions: [], code: [] };
  const scripts: Promise<unknown>[] = [];

  const work = async () => {
    // A new browser and profile for every case.
    browser = await chromium.launch({
      chromiumSandbox: true,
      // "<-loopback>" stops Chromium from skipping the proxy for localhost.
      proxy: { server: guard.url, bypass: "<-loopback>" },
      // WebRTC would otherwise send UDP around the proxy.
      args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-quic"],
    });
    // A phone-sized window, which is how the person would have seen it.
    const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: "block", viewport: { width: 390, height: 760 } });
    // Only reading is allowed, so form posts, fetch posts and beacons are dropped.
    await context.route("**/*", (route) =>
      ["GET", "HEAD"].includes(route.request().method()) ? route.continue() : route.abort(),
    );
    await context.routeWebSocket(/.*/, (socket) => socket.close());
    // Stops GET forms, which the method check cannot tell apart from links.
    await context.addInitScript(() => {
      addEventListener("submit", (event) => event.preventDefault(), true);
      HTMLFormElement.prototype.submit = () => {};
      HTMLFormElement.prototype.requestSubmit = () => {};
    });

    const page = await context.newPage();
    page.on("download", (download) => result.downloads.length < MAX_LISTED && result.downloads.push(download.url()));
    page.on("dialog", (dialog) => void dialog.dismiss().catch(() => {}));
    page.on("request", (request) => {
      if (result.redirects.length < MAX_LISTED && request.isNavigationRequest() && request.frame() === page.mainFrame()) result.redirects.push(request.url());
    });

    context.on("response", (response) => {
      if (response.request().resourceType() !== "script" || scripts.length >= MAX_SCRIPTS) return;
      scripts.push(response.text().then((text) => clues.code.push(text.slice(0, MAX_SCRIPT))).catch(() => {}));
    });
    const response = await page.goto(url, { waitUntil: "load", timeout: timeoutMs });
    result.status = response?.status() ?? null;
    await page.waitForTimeout(1500); // let scripts redirect or draw
    result.finalUrl = page.url();
    result.title = (await page.title()).slice(0, 300);
    result.design = await page.locator("body *").evaluateAll((elements) =>
      [...new Set(elements.slice(0, 3000).map((el) => `${el.tagName}.${el.getAttribute("class") ?? ""}`.slice(0, 80)))].slice(0, 500),
    );
    await showTheTrap(context, page, result.shots, result, frames, clues);
    await Promise.all(scripts);
  };

  try {
    await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`visit stopped after ${timeoutMs / 1000} seconds`)), timeoutMs);
      }),
    ]);
  } catch (error) {
    // Running out of time part way through the steps keeps what was already seen.
    if (!result.shots.length) result.error = (error instanceof Error ? error.message : String(error)).split("\n")[0]!;
  } finally {
    clearTimeout(timer);
    await browser?.close().catch(() => {});
    guard.close();
  }
  if (result.finalUrl) result.destinations = findDestinations(result.finalUrl, clues);
  // Only a page that asks for something is a trap worth replaying.
  if (result.shots.some((s) => s.asks.length)) result.replay = await makeReplay(frames);
  result.redirects = result.redirects.filter((u) => u !== new URL(url).href);
  return result;
}
