import http from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { handle, type Reply, type Update } from "./handle.js";
import type { Store } from "./store.js";
import type { Case } from "../schema.js";

export type Photo = { image: string; caption: string };

const digest = (value: string) => createHash("sha256").update(value).digest();

export type BotOptions = {
  store: Store;
  secret: string;
  key: string;
  send: (reply: Reply) => Promise<void>;
  // Looks into a saved case and returns it with a verdict, plus what to send back.
  investigate?: (record: Case) => Promise<{ record: Case; text: string; images?: string[] }>;
  sendPhotos?: (chatId: number, photos: Photo[]) => Promise<void>;
};

export function createBot({ store, secret, key, send, investigate, sendPhotos }: BotOptions) {
  async function respond(reply: Reply) {
    await send(reply);
    if (reply.followUp) await send({ chatId: reply.chatId, text: reply.followUp });
    if (!reply.check || !investigate) return;
    const { record, text, images = [] } = await investigate(reply.check);
    // Nothing is sent or kept about a case the user has since deleted.
    if (!store.update(record)) return;
    store.saveImages(record.id, images);
    await send({ chatId: reply.chatId, text });
    // The trap is shown only when there is one to warn about.
    const risk = record.verdict?.risk;
    if (sendPhotos && images.length && (risk === "high" || risk === "suspicious")) {
      await sendPhotos(reply.chatId, images.map((image, i) => ({ image, caption: record.screenshots[i]!.caption })));
    }
  }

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
      if (reply) respond(reply).catch((error: Error) => console.error("reply failed:", error.message));
    });
  });
}
