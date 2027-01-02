import http from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { handle, heard, seen, type Reply, type Update } from "./handle.js";
import type { Language, Transcript } from "./voice.js";
import type { Store } from "./store.js";
import type { Case } from "../schema.js";
import { landingPage } from "../landing/page.js";
import { naughtyPage } from "../naughty/page.js";
import type { Ask } from "../campaign/commands.js";
import type { Ask as Mail, Message } from "../takedown/mail.js";
import { alertFor } from "./shield.js";
import { hash } from "./redact.js";

export type Photo = { image: string; caption: string };

const digest = (value: string) => createHash("sha256").update(value).digest();

export type BotOptions = {
  store: Store;
  secret: string;
  key: string;
  send: (reply: Reply) => Promise<void>;
  // Looks into a saved case and returns it with a verdict, plus what to send back.
  investigate?: (record: Case) => Promise<{ record: Case; text: string; images?: string[]; replay?: string | null; remember?: () => Promise<void> }>;
  // Finishes deletions owed to outside services.
  tidy?: () => Promise<void>;
  sendPhotos?: (chatId: number, photos: Photo[]) => Promise<void>;
  sendVideo?: (chatId: number, video: string, caption: string) => Promise<void>;
  // Returns the messages that help someone get a website taken down.
  report?: (record: Case) => Promise<string[]>;
  // The reviewer's campaign work. Returns what to send back.
  campaigns?: (ask: Ask) => Promise<string[]>;
  // Asks for, approves or tests an emailed report. Returns what to tell each person.
  mail?: (ask: Mail, chatId: number) => Promise<Message[]>;
  transcribe?: (fileId: string, mimeType: string, language: Language) => Promise<Transcript>;
  readImage?: (fileId: string, mimeType: string) => Promise<string>;
  deep?: (url: string) => Promise<string>;
  // The daily job. It runs only for a caller that holds its secret.
  daily?: { secret: string; run: () => Promise<object> };
  admin?: number; // the reviewer's chat
  botName?: string; // for the dispute links
};

export function createBot({ store, secret, key, send, investigate, sendPhotos, sendVideo, report, transcribe, readImage, daily, admin, botName = "", tidy, campaigns, mail, deep }: BotOptions) {
  let checking = false;

  // The Sprite may pause once a request ends, so this one stays open until the work is done.
  async function runDaily(res: http.ServerResponse) {
    checking = true;
    res.writeHead(200, { "content-type": "text/plain" });
    const alive = setInterval(() => res.write("."), 10_000);
    try {
      res.end(`\n${JSON.stringify(await daily!.run())}\n`);
    } catch (error) {
      console.error("recheck failed:", error instanceof Error ? error.message : "unknown");
      res.end("\nfailed\n");
    } finally {
      clearInterval(alive);
      checking = false;
    }
  }

  async function respond(reply: Reply): Promise<void> {
    await send(reply);
    if (reply.listen) {
      const { fileId, mimeType, language } = reply.listen;
      const transcript = await transcribe?.(fileId, mimeType, language).catch((error: Error) => {
        console.error("transcription failed:", error.message);
        return null;
      });
      return respond(heard(reply.chatId, reply.listen, transcript ?? null, store, key));
    }
    if (reply.look) {
      const words = await readImage?.(reply.look.fileId, reply.look.mimeType).catch((error: Error) => {
        console.error("screenshot not read:", error.message);
        return null;
      });
      return respond(seen(reply.chatId, reply.look, words ?? null, store, key));
    }
    if (reply.deep) {
      const text = await deep?.(reply.deep).catch((error: Error) => (console.error("closer look failed:", error.message), null));
      return send({ chatId: reply.chatId, text: text ?? "I could not take a closer look just now. Please try again. Until then, do not sign in or share any code there." });
    }
    if (reply.photo) await sendPhotos?.(reply.chatId, [{ image: reply.photo, caption: "What the page showed." }]);
    if (reply.notify) await send(reply.notify);
    if (reply.followUp) await send({ chatId: reply.chatId, text: reply.followUp });
    if (reply.report && report) {
      for (const text of await report(reply.report)) await send({ chatId: reply.chatId, text });
    }
    if (reply.mail) {
      const messages = await mail?.(reply.mail, reply.chatId).catch((error: Error): Message[] => {
        console.error("report email failed:", error.message);
        return [{ chatId: reply.chatId, text: "That did not work just now. You can send the command again." }];
      });
      for (const { chatId, text, photo } of messages ?? [{ chatId: reply.chatId, text: "I cannot email reports yet. /report gives you a draft you can send yourself." }] as Message[]) {
        // One person's chat being closed must not keep the message from the other.
        await send({ chatId, text }).catch((error: Error) => console.error("report message not sent:", error.message));
        if (photo) await sendPhotos?.(chatId, [{ image: photo, caption: "What the page showed." }]).catch((error: Error) => console.error("report picture not sent:", error.message));
      }
    }
    if (reply.campaign && campaigns) {
      const texts = await campaigns(reply.campaign).catch((error: Error) => {
        console.error("campaign failed:", error.message);
        return ["That did not work just now. You can send the command again."];
      });
      for (const text of texts) await send({ chatId: reply.chatId, text });
    }
    if (!reply.check || !investigate) return;
    const outcome = await investigate(reply.check).catch((error: Error) => console.error("check failed:", error.name));
    // Silence would leave the person waiting, and perhaps paying.
    if (!outcome) {
      return send({ chatId: reply.chatId, text: "I could not finish checking that. Do not pay, sign in or share any code until you have confirmed who sent it. You can send it again." });
    }
    const { record, text, images = [], replay, remember } = outcome;
    // Nothing is sent or kept about a case the user has since deleted.
    if (!store.update(record)) return;
    store.saveImages(record.id, images);
    await send({ chatId: reply.chatId, text });
    await remember?.().catch((error: Error) => console.error("case not indexed:", error.message));
    // Looked up now, not before the check, so leaving stops an alert already on its way.
    const alert = record.verdict && alertFor(hash(String(reply.chatId), key), record.verdict.risk, store);
    if (alert) await send(alert).catch((error: Error) => console.error("family alert failed:", error.message));
    // The trap is shown only when there is one to warn about.
    const risk = record.verdict?.risk;
    if (risk !== "high" && risk !== "suspicious") return;
    // The video says it best. The still pictures stand in if it cannot be made or sent.
    if (replay && sendVideo) {
      const sentIt = await sendVideo(reply.chatId, replay, "What would have happened if you had tapped the link. Boxes marked in red are what it wants from you.")
        .then(() => true, (error: Error) => (console.error("replay not sent:", error.message), false));
      if (sentIt) return;
    }
    if (sendPhotos && images.length) {
      await sendPhotos(reply.chatId, images.map((image, i) => ({ image, caption: record.screenshots[i]!.caption })));
    }
  }

  return http.createServer((req, res) => {
    const end = (status: number) => void res.writeHead(status).end();
    if (req.method === "GET" && req.url === "/health") return end(200);
    // The public pages: the front page, and the list of what a reviewer approved.
    if (req.method === "GET" && /^\/(naughty)?$/.test(req.url ?? "")) {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'",
        "x-content-type-options": "nosniff",
      });
      return void res.end(req.url === "/" ? landingPage(botName) : naughtyPage(store.listed(), botName));
    }
    const picture = req.method === "GET" && /^\/naughty\/img\/(n_\w+)\.png$/.exec(req.url ?? "");
    if (picture) {
      const image = store.entryImage(picture[1]!);
      return image ? void res.writeHead(200, { "content-type": "image/png" }).end(image) : end(404);
    }
    if (req.method === "POST" && req.url === "/recheck" && daily) {
      if (!timingSafeEqual(digest(req.headers.authorization ?? ""), digest(`Bearer ${daily.secret}`))) return end(401);
      return checking ? end(409) : void runDaily(res);
    }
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
        reply = handle(JSON.parse(Buffer.concat(chunks).toString()) as Update, store, key, Date.now(), admin, botName);
      } catch (error) {
        // Never log the message itself. Answer 200 so Telegram does not resend it for ever.
        console.error("could not handle an update:", error instanceof Error ? error.name : "unknown");
        return end(200);
      }
      end(200);
      tidy?.().catch((error: Error) => console.error("not yet deleted:", error.message));
      if (reply) respond(reply).catch((error: Error) => console.error("reply failed:", error.message));
    });
  });
}
