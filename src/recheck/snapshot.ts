// What a page looked like, kept small enough to compare from one day to the next.
import { getDomain } from "tldts";
import { askedFor } from "../scam/rules.js";
import type { Visit } from "../scam/sources.js";

export type Snapshot = { domain: string; words: string[]; design: string[]; asks: string[] };

export function snapshotOf(visit: Visit): Snapshot {
  const host = new URL(visit.finalUrl ?? visit.url).hostname;
  return {
    domain: getDomain(host) ?? host,
    // Words with digits change by themselves: dates, counters, amounts left.
    words: [...new Set(visit.text.toLowerCase().match(/(?<![\p{L}\d])\p{L}{2,}(?![\p{L}\d])/gu) ?? [])].slice(0, 400),
    design: visit.design,
    asks: askedFor(visit.fields),
  };
}

// Share of items two lists have in common.
function likeness(a: string[], b: string[]): number {
  const one = new Set(a);
  const all = new Set([...a, ...b]);
  return all.size ? b.filter((x) => one.has(x)).length / all.size : 1;
}

// Compared with every look remembered, so a page that flips between two versions alerts once.
export function compare(seen: Snapshot[], now: Snapshot): "moved" | "page_changed" | null {
  if (!seen.length) return null;
  if (seen.every((s) => s.domain !== now.domain)) return "moved";
  const differs = (s: Snapshot) =>
    likeness(s.words, now.words) < 0.7 || likeness(s.design, now.design) < 0.7 || now.asks.some((a) => !s.asks.includes(a));
  return seen.every(differs) ? "page_changed" : null;
}
