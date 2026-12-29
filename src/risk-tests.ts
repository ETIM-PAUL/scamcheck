// One call each to Telegram, Firecrawl and the AI model through Sprite connectors.
// Run on scamcheck-core. No API keys live here: the gateway adds them.
import { connector } from "./gateway.js";
import { liveSources, MODEL } from "./scam/sources.js";

async function call(url: string, body?: unknown): Promise<any> {
  const res = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

async function telegram(): Promise<string> {
  const base = await connector("custom_api", "https://api.telegram.org");
  let chat: string | number | undefined = process.env.TELEGRAM_CHAT_ID;
  if (!chat) {
    const updates = await call(`${base}/getUpdates`);
    chat = updates.result.findLast((u: any) => u.message)?.message.chat.id;
  }
  if (!chat) throw new Error("send your bot any message first, then run again");
  const sent = await call(`${base}/sendMessage`, { chat_id: chat, text: "ScamCheck risk test" });
  return `sent message ${sent.result.message_id}`;
}

async function firecrawl(): Promise<string> {
  const base = await connector("firecrawl");
  const page = await call(`${base}/v2/scrape`, { url: "https://example.com", formats: ["markdown"] });
  const markdown: string = page.data?.markdown ?? "";
  if (!markdown) throw new Error("no page text returned");
  return `read ${markdown.length} characters`;
}

async function model(): Promise<string> {
  const answer = await liveSources.model("<material>\nYou won 5,000,000 naira. Send your PIN to claim.\n</material>");
  return `${MODEL} scored it ${answer.score}`;
}

let failed = false;
for (const [name, test] of Object.entries({ telegram, firecrawl, model })) {
  try {
    console.log(`PASS ${name}: ${await test()}`);
  } catch (error) {
    failed = true;
    console.log(`FAIL ${name}: ${error instanceof Error ? error.message : error}`);
  }
}
process.exitCode = failed ? 1 : 0;
