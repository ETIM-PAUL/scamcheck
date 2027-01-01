// What the reviewer's campaign commands do. Only handle() decides who may send them.
import { defang } from "../naughty/entry.js";
import type { Index } from "../family/similar.js";
import type { Sources } from "../scam/sources.js";
import type { Store } from "../bot/store.js";
import type { Lookups } from "../takedown/report.js";
import { pack, type Drive } from "./box.js";
import { campaignsOf, collect, reportsFor, summary } from "./group.js";

export type Ask = { do: "collect" | "list" | "show" | "pack"; arg: string };
type Tools = { store: Store; sources: Sources; lookups: Lookups; drive: Drive; key: string; index?: Index; waitMs?: number };

const CATCH_UP = 3; // listed sites visited for each /campaigns, as each can take a minute

// Telegram refuses messages over 4096 characters.
function fit(text: string, limit = 3900): string[] {
  const parts: string[] = [];
  for (const block of text.split("\n\n").map((b) => b.slice(0, limit))) {
    const last = parts.at(-1);
    if (last !== undefined && last.length + block.length + 2 <= limit) parts[parts.length - 1] = `${last}\n\n${block}`;
    else parts.push(block);
  }
  return parts;
}

export async function campaigns(ask: Ask, { store, sources, lookups, drive, key, index, waitMs }: Tools): Promise<string[]> {
  const gather = (entry: { id: string; domain: string }) => collect(entry, store, sources, key, index);
  const all = () => campaignsOf(store.sites(), key);

  if (ask.do === "collect") {
    const entry = store.listed().find((e) => e.domain === ask.arg);
    if (!entry) return [];
    if (!(await gather(entry))) return [`I could not open ${defang(entry.domain)} to collect evidence. Send /campaigns to try again.`];
    const campaign = all().find((c) => c.sites.some((s) => s.id === entry.id));
    return [campaign
      ? `🕸 ${defang(entry.domain)} looks related to ${campaign.sites.length - 1} other listed website${campaign.sites.length === 2 ? "" : "s"}. They share ${campaign.why.join(", ")}.\n\n/campaign ${campaign.id}`
      : `Evidence saved for ${defang(entry.domain)}. It is not linked to another listed website yet.`];
  }
  if (ask.do === "list") {
    const have = new Set(store.sites().map((s) => s.id));
    for (const entry of store.listed().filter((e) => !have.has(e.id)).slice(0, CATCH_UP)) await gather(entry);
    const found = all();
    if (!found.length) return ["No listed websites look related yet."];
    return fit(found.map((c) => `🕸 ${c.id}: ${c.sites.map((s) => defang(s.domain)).join(", ")}\nThey share ${c.why.join(", ")}.\n/campaign ${c.id}`).join("\n\n"));
  }
  const campaign = all().find((c) => c.id === ask.arg);
  if (!campaign) return ["I have no campaign with that ID. Send /campaigns."];
  const { reports, missing } = await reportsFor(campaign, lookups, waitMs);
  const gaps = missing.length ? `\n\nI could not find an abuse contact for ${missing.join(", ")}. Send the command again later to retry.` : "";
  if (ask.do === "pack") {
    const { folder, files } = await pack(campaign, reports, store, drive);
    return [`📦 ${files} files for ${campaign.id} are in Box:\nhttps://app.box.com/folder/${folder}\n\nOnly the Box account can open it. To show it to someone, share the folder from Box.${gaps}`];
  }
  return [
    ...fit(`🕸 ${summary(campaign)}`),
    `${reports.length ? "Check the evidence, then send each draft below yourself.\n" : ""}To save the evidence in Box: /pack ${campaign.id}${gaps}`,
    ...reports.flatMap((r) => fit(`To: ${r.name}, ${r.email}\n\n${r.text}`)),
  ];
}
