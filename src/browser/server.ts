// Runs on the Browser Sprite. Holds no user data: a link comes in, what the page did goes out.
import http from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { visit } from "./visit.js";
import { deepVisit } from "./deep.js";

const digest = (value: string) => createHash("sha256").update(value).digest();

export function createBrowserService(secret: string, open: typeof visit = visit, maxAtOnce = 2, deep: typeof deepVisit = deepVisit) {
  let running = 0;
  return http.createServer((req, res) => {
    const send = (status: number, body?: unknown) =>
      void res.writeHead(status, { "content-type": "application/json" }).end(body ? JSON.stringify(body) : undefined);
    if (req.method !== "POST" || !["/visit", "/deep"].includes(req.url ?? "")) return send(404);
    if (!timingSafeEqual(digest(req.headers.authorization ?? ""), digest(`Bearer ${secret}`))) return send(401);
    if (running >= maxAtOnce) return send(429);
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 10_000) req.destroy();
    });
    req.on("end", async () => {
      running++;
      try {
        const link = String(JSON.parse(body).url);
        if (req.url === "/deep") return send(200, await deep(link));
        const { shots, replay, ...result } = await open(link);
        send(200, { ...result, replay: replay?.toString("base64") ?? null, shots: shots.map((s) => ({ ...s, image: s.image.toString("base64") })) });
      } catch {
        send(400);
      } finally {
        running--;
      }
    });
  });
}

if (process.argv[1]?.endsWith("browser/server.js")) {
  const secret = process.env.BROWSER_SECRET;
  if (!secret || secret.length < 32) throw new Error("BROWSER_SECRET must be set to at least 32 random characters");
  createBrowserService(secret).listen(Number(process.env.PORT ?? 8080), () => console.log("browser service listening"));
}
