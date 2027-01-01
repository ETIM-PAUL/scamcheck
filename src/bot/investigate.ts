// What happens to a saved case: check it, find its relatives, and word the answer.
import { ALIKE, remember, wording, type Index } from "../family/similar.js";
import { familyOf, formatFamily } from "../family/tree.js";
import { QUIET_DAYS, worthWatching } from "../recheck/run.js";
import { snapshotOf } from "../recheck/snapshot.js";
import { check, formatVerdict } from "../scam/check.js";
import { formatNext, locate, type Place } from "../scam/playbook.js";
import type { Sources } from "../scam/sources.js";
import type { Case } from "../schema.js";
import type { Store } from "./store.js";

// Messages from one scam tend to arrive within this time.
const SAME_STORY_MS = 14 * 86_400_000;

export async function investigate(opened: Case, store: Store, sources: Sources, key: string, index?: Index) {
  const { record, screenshots, replay, visit } = await check(opened, sources, { key, pastHighRisk: (value) => store.pastHighRisk(value, opened.id) });
  const watch = worthWatching(record) && visit !== null;
  // What it looks like today is what tomorrow is compared with.
  if (watch) store.saveWatch(record.id, [snapshotOf(visit)], Date.now());
  // The answer does not depend on this, so a failure only loses the link between cases.
  const words = index && wording(record, visit?.text ?? "", key);
  let vector: number[] | null = null;
  let alike: string[] = [];
  let place: Place | null = null;
  if (index && words) {
    try {
      vector = (await index.embed([words]))[0]!;
      const [cases, step] = await Promise.all([index.search(vector), locate(vector, index)]);
      alike = cases.filter((m) => m.score >= ALIKE).map((m) => m.id);
      place = step;
    } catch (error) {
      console.error("similar cases not found:", error instanceof Error ? error.message : "unknown");
    }
  }
  const risk = record.verdict?.risk;
  const risky = risk === "high" || risk === "suspicious";
  const keep = index && vector && risky ? vector : null;
  // A genuine first message can read like a scam's, so a step is only named once something looked risky.
  const earlier = place ? store.placesBefore(record.id, Date.now() - SAME_STORY_MS).filter((e) => e.playbook === place!.playbook) : [];
  const next = place && (risky || earlier.some((e) => e.risky)) ? formatNext(place, earlier) : "";
  if (place) store.savePlace(record.id, place);
  const text = [
    formatVerdict(record),
    next,
    formatFamily(familyOf(record, store.riskyCases(), alike)),
    record.verdict?.risk === "high" && record.input.links.length ? "Send /report and I will help you get this website taken down." : "",
    watch ? `I will check this link daily and tell you if it changes or goes offline. I stop after ${QUIET_DAYS} days without a change.` : "",
  ].filter(Boolean).join("\n\n");
  // Called once the case is saved. Only risky cases are kept in the index.
  return { record, text, images: screenshots, replay, ...(keep && { remember: () => remember(record.id, keep, store, index!) }) };
}
