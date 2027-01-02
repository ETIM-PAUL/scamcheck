// `node main.js seed-playbooks` loads the known scam steps into Pinecone.
// `node main.js` runs the bot. `node main.js set-webhook <public url>` points Telegram at it.
import { createBot } from "./server.js";
import { openStore } from "./store.js";
import { investigate } from "./investigate.js";
import { liveLookups, takedownReport } from "../takedown/report.js";
import { mailer, reportable } from "../takedown/mail.js";
import { box } from "../campaign/box.js";
import { campaigns } from "../campaign/commands.js";
import { recheck } from "../recheck/run.js";
import { sendPhotos, sendVideo, telegram } from "./telegram.js";
import { transcribe } from "./voice.js";
import { readImage } from "./screenshot.js";
import { formatDeep } from "./deep.js";
import type { DeepReport } from "../browser/deep.js";
import { askBrowser, liveSources } from "../scam/sources.js";
import { seed } from "../scam/playbook.js";
import { pinecone, tidy } from "../family/similar.js";

function required(name: string): string {
  const value = process.env[name];
  if (!value || value.length < 32) throw new Error(`${name} must be set to at least 32 random characters`);
  return value;
}

const secret = required("WEBHOOK_SECRET");
const [command, url] = process.argv.slice(2);

if (command === "set-webhook") {
  if (!url?.startsWith("https://")) throw new Error("give the public https address of this Sprite");
  await telegram("setWebhook", {
    url: new URL("/telegram", url).href,
    secret_token: secret,
    allowed_updates: ["message"],
  });
  console.log("webhook set");
} else if (command === "seed-playbooks") {
  if (!process.env.PINECONE_INDEX) throw new Error("PINECONE_INDEX must name the Pinecone index");
  console.log(`${await seed(pinecone(process.env.PINECONE_INDEX))} examples saved`);
} else {
  const store = openStore(process.env.DATABASE_PATH ?? "scamcheck.db");
  const key = required("IDENTIFIER_KEY");
  const send = async (chatId: number, text: string) => {
    await telegram("sendMessage", { chat_id: chatId, text, link_preview_options: { is_disabled: true } });
  };
  // Without an index name, cases are linked by exact details only.
  const index = process.env.PINECONE_INDEX ? pinecone(process.env.PINECONE_INDEX) : undefined;
  const admin = Number(process.env.ADMIN_CHAT_ID) || undefined;
  // Reports are emailed as soon as there is an address to send from, one for replies, and a reviewer to approve them.
  const { REPORT_FROM: from, REPORT_REPLY_TO: replyTo } = process.env;
  const mail = admin && from && replyTo ? mailer({ store, admin, from, replyTo }) : undefined;
  console.log(mail ? "report emails are on" : "report emails are off: set REPORT_FROM, REPORT_REPLY_TO and ADMIN_CHAT_ID");
  const bot = createBot({
    store,
    secret,
    key,
    sendPhotos,
    sendVideo,
    report: (record) => takedownReport(record, liveLookups, Boolean(mail && reportable(record))),
    ...(mail && { mail }),
    campaigns: (ask) => campaigns(ask, { store, sources: liveSources, lookups: liveLookups, drive: box, key, index }),
    transcribe,
    readImage,
    deep: async (link) => formatDeep((await askBrowser("/deep", link)) as DeepReport),
    admin,
    botName: process.env.BOT_NAME,
    investigate: (opened) => investigate(opened, store, liveSources, key, index),
    ...(index && { tidy: () => tidy(store, index) }),
    send: ({ chatId, text }) => send(chatId, text),
    ...(process.env.RECHECK_SECRET && {
      daily: { secret: required("RECHECK_SECRET"), run: () => recheck({ store, sources: liveSources, send, key }) },
    }),
  });
  const port = Number(process.env.PORT ?? 8080);
  bot.listen(port, () => console.log(`ScamCheck bot listening on ${port}`));
}
