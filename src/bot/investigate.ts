// What happens to a saved case: check it, find its relatives, and word the answer.
import { ALIKE, remember, wording, type Index } from "../family/similar.js";
import { familyOf, formatFamily } from "../family/tree.js";
import { QUIET_DAYS, worthWatching } from "../recheck/run.js";
import { snapshotOf } from "../recheck/snapshot.js";
import { check, formatVerdict } from "../scam/check.js";
import type { Sources } from "../scam/sources.js";
import type { Case } from "../schema.js";
import type { Store } from "./store.js";

export async function investigate(opened: Case, store: Store, sources: Sources, key: string, index?: Index) {
  const { record, screenshots, replay, visit } = await check(opened, sources, { key, pastHighRisk: (value) => store.pastHighRisk(value, opened.id) });
  const watch = worthWatching(record) && visit !== null;
  // What it looks like today is what tomorrow is compared with.
  if (watch) store.saveWatch(record.id, [snapshotOf(visit)], Date.now());
  // The answer does not depend on this, so a failure only loses the link between cases.
  const words = index && wording(record, visit?.text ?? "", key);
  let vector: number[] | null = null;
  let alike: string[] = [];
  if (index && words) {
    try {
      vector = await index.embed(words);
      alike = (await index.search(vector)).filter((m) => m.score >= ALIKE).map((m) => m.id);
    } catch (error) {
      console.error("similar cases not found:", error instanceof Error ? error.message : "unknown");
    }
  }
  const risk = record.verdict?.risk;
  const keep = index && vector && (risk === "high" || risk === "suspicious") ? vector : null;
  const text = [
    formatVerdict(record),
    formatFamily(familyOf(record, store.riskyCases(), alike)),
    record.verdict?.risk === "high" && record.input.links.length ? "Send /report and I will help you get this website taken down." : "",
    watch ? `I will check this link daily and tell you if it changes or goes offline. I stop after ${QUIET_DAYS} days without a change.` : "",
  ].filter(Boolean).join("\n\n");
  // Called once the case is saved. Only risky cases are kept in the index.
  return { record, text, images: screenshots, replay, ...(keep && { remember: () => remember(record.id, keep, store, index!) }) };
}
