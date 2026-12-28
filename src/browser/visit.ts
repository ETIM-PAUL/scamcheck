// Visit one link in a throwaway browser. It only reads: nothing is typed, clicked or sent.
// Everything returned comes from the page and is untrusted.
import { chromium, type Browser } from "playwright";
import { startGuard, type GuardOptions } from "./guard.js";

export type Field = { type: string; name: string; placeholder: string; autocomplete: string; label: string };

export type VisitResult = {
  url: string;
  finalUrl: string | null;
  redirects: string[];
  title: string;
  text: string;
  fields: Field[];
  screenshot: Buffer | null;
  blocked: string[];
  downloads: string[];
  error: string | null;
};

export type VisitOptions = GuardOptions & { timeoutMs?: number };

export async function visit(url: string, { timeoutMs = 30_000, ...guardOptions }: VisitOptions = {}): Promise<VisitResult> {
  const result: VisitResult = {
    url, finalUrl: null, redirects: [], title: "", text: "", fields: [],
    screenshot: null, blocked: [], downloads: [], error: null,
  };
  if (!["http:", "https:"].includes(URL.parse(url)?.protocol ?? "")) {
    return { ...result, error: "only http and https links can be visited" };
  }

  const guard = await startGuard(guardOptions);
  result.blocked = guard.blocked;
  let browser: Browser | undefined;
  let timer: NodeJS.Timeout | undefined;

  const work = async () => {
    // A new browser and profile for every case.
    browser = await chromium.launch({
      chromiumSandbox: true,
      // "<-loopback>" stops Chromium from skipping the proxy for localhost.
      proxy: { server: guard.url, bypass: "<-loopback>" },
      // WebRTC would otherwise send UDP around the proxy.
      args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-quic"],
    });
    const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: "block" });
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
    page.on("download", (download) => result.downloads.push(download.url()));
    page.on("dialog", (dialog) => void dialog.dismiss().catch(() => {}));
    page.on("request", (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) result.redirects.push(request.url());
    });

    await page.goto(url, { waitUntil: "load", timeout: timeoutMs });
    await page.waitForTimeout(1500); // let scripts redirect or draw
    result.finalUrl = page.url();
    result.title = (await page.title()).slice(0, 300);
    result.text = (await page.locator("body").innerText()).slice(0, 20_000);
    result.fields = await page.locator("input, textarea, select").evaluateAll((elements) =>
      elements.slice(0, 100).map((element) => {
        const input = element as HTMLInputElement;
        const cut = (value: string | null | undefined) => (value ?? "").trim().slice(0, 100);
        return {
          type: cut(input.type),
          name: cut(input.name),
          placeholder: cut(input.getAttribute("placeholder")),
          autocomplete: cut(input.getAttribute("autocomplete")),
          label: cut(input.labels?.[0]?.innerText ?? input.getAttribute("aria-label")),
        };
      }),
    );
    result.screenshot = await page.screenshot();
  };

  try {
    await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`visit stopped after ${timeoutMs / 1000} seconds`)), timeoutMs);
      }),
    ]);
  } catch (error) {
    result.error = (error instanceof Error ? error.message : String(error)).split("\n")[0]!;
  } finally {
    clearTimeout(timer);
    await browser?.close().catch(() => {});
    guard.close();
  }
  result.redirects = result.redirects.filter((u) => u !== new URL(url).href);
  return result;
}
