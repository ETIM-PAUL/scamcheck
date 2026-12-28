// `node main.js` runs the bot. `node main.js set-webhook <public url>` points Telegram at it.
import { createBot } from "./server.js";
import { openStore } from "./store.js";
import { QUIET_DAYS, recheck, worthWatching } from "../recheck/run.js";
import { snapshotOf } from "../recheck/snapshot.js";
import { sendPhotos, telegram } from "./telegram.js";
import { check, formatVerdict } from "../scam/check.js";
import { liveSources } from "../scam/sources.js";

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
} else {
  const store = openStore(process.env.DATABASE_PATH ?? "scamcheck.db");
  const key = required("IDENTIFIER_KEY");
  const send = (chatId: number, text: string) =>
    telegram("sendMessage", { chat_id: chatId, text, link_preview_options: { is_disabled: true } });
  const bot = createBot({
    store,
    secret,
    key,
    sendPhotos,
    investigate: async (opened) => {
      const { record, screenshots, visit } = await check(opened, liveSources, { key, pastHighRisk: (value) => store.pastHighRisk(value, opened.id) });
      const watch = worthWatching(record) && visit !== null;
      // What it looks like today is what tomorrow is compared with.
      if (watch) store.saveWatch(record.id, [snapshotOf(visit)], Date.now());
      const later = watch ? `\n\nI will check this link daily and tell you if it changes. I stop after ${QUIET_DAYS} days without a change.` : "";
      return { record, text: formatVerdict(record) + later, images: screenshots };
    },
    send: ({ chatId, text }) => send(chatId, text),
    ...(process.env.RECHECK_SECRET && {
      daily: { secret: required("RECHECK_SECRET"), run: () => recheck({ store, sources: liveSources, send, key }) },
    }),
  });
  const port = Number(process.env.PORT ?? 8080);
  bot.listen(port, () => console.log(`ScamCheck bot listening on ${port}`));
}
