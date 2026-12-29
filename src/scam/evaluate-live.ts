// The labelled test set through the whole check with the real AI model. Made-up domains do not
// resolve, so what each page would show comes from the set's simulated facts. Run on scamcheck-core.
import { readFileSync } from "node:fs";
import { handle, type Update } from "../bot/handle.js";
import { openStore } from "../bot/store.js";
import type { Field } from "../browser/visit.js";
import { check } from "./check.js";
import type { Asks } from "./rules.js";
import { liveSources, type Sources } from "./sources.js";

type Example = { id: string; label: string; text: string | null; links: string[]; simulated: { domainAgeDays: number | null; pageAsksFor: Asks[] } | null };

const BOXES: Record<Asks, Partial<Field>> = {
  pin: { name: "pin" }, otp: { name: "otp" }, password: { type: "password" }, card: { name: "cardnumber" }, seed_phrase: { label: "recovery phrase" },
};
const box = (asks: Asks): Field => ({ type: "text", name: "", placeholder: "", autocomplete: "", label: "", ...BOXES[asks] });

const examples: Example[] = JSON.parse(readFileSync("testset/examples.json", "utf8"));
const key = "e".repeat(32);
const store = openStore(":memory:");
let number = 0;
let wrong = 0;
for (const e of examples) {
  number++;
  const text = [e.text, ...e.links].filter(Boolean).join(" ");
  const entities = e.links.map((l) => ({ type: "url", offset: text.indexOf(l), length: l.length }));
  const update: Update = { update_id: number, message: { chat: { id: number, type: "private" }, text, entities } };
  const record = handle(update, store, key)!.check!;
  const sources: Sources = {
    visit: async (url) => ({
      url, finalUrl: url, redirects: [], title: "", text: "", design: [], shots: [], blocked: [], downloads: [], error: null,
      fields: (e.simulated?.pageAsksFor ?? []).map(box),
    }),
    domainAgeDays: async () => e.simulated?.domainAgeDays ?? null,
    search: async () => [],
    model: liveSources.model,
  };
  const { verdict } = (await check(record, sources, { key })).record;
  const flagged = verdict!.risk === "high" || verdict!.risk === "suspicious";
  const mistake = flagged !== (e.label === "scam") || verdict!.modelScore === null;
  if (mistake) wrong++;
  console.log(`${mistake ? "MISTAKE" : "ok     "} ${e.id} ${verdict!.risk} rules=${verdict!.ruleScore} model=${verdict!.modelScore}`);
}
console.log(`${examples.length - wrong} of ${examples.length} right`);
