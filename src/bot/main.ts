// `node main.js` runs the bot. `node main.js set-webhook <public url>` points Telegram at it.
import { createBot } from "./server.js";
import { openStore } from "./store.js";
import { telegram } from "./telegram.js";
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
  const bot = createBot({
    store,
    secret,
    key,
    investigate: async (opened) => {
      const { record } = await check(opened, liveSources, { key, pastHighRisk: (value) => store.pastHighRisk(value, opened.id) });
      // Images are not stored until Show the Trap, so the case must not point at any.
      return { record: { ...record, screenshots: [] }, text: formatVerdict(record) };
    },
    send: ({ chatId, text }) => telegram("sendMessage", { chat_id: chatId, text, link_preview_options: { is_disabled: true } }),
  });
  const port = Number(process.env.PORT ?? 8080);
  bot.listen(port, () => console.log(`ScamCheck bot listening on ${port}`));
}
