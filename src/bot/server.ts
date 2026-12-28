import http from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { handle, type Reply, type Update } from "./handle.js";
import type { Store } from "./store.js";

const digest = (value: string) => createHash("sha256").update(value).digest();

export type BotOptions = { store: Store; secret: string; key: string; send: (reply: Reply) => Promise<void> };

export function createBot({ store, secret, key, send }: BotOptions) {
  return http.createServer((req, res) => {
    const end = (status: number) => void res.writeHead(status).end();
    if (req.method === "GET" && req.url === "/health") return end(200);
    if (req.method !== "POST" || req.url !== "/telegram") return end(404);
    // Checked before the body is read: only Telegram knows this value.
    const given = String(req.headers["x-telegram-bot-api-secret-token"] ?? "");
    if (!timingSafeEqual(digest(given), digest(secret))) return end(401);

    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1_000_000) req.destroy();
      else chunks.push(chunk);
    });
    req.on("end", () => {
      let reply: Reply | null;
      try {
        reply = handle(JSON.parse(Buffer.concat(chunks).toString()) as Update, store, key);
      } catch (error) {
        // Never log the message itself. Answer 200 so Telegram does not resend it for ever.
        console.error("could not handle an update:", error instanceof Error ? error.name : "unknown");
        return end(200);
      }
      end(200);
      if (reply) send(reply).catch((error: Error) => console.error("reply failed:", error.message));
    });
  });
}
