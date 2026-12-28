// Scores the labelled test set with the rules alone, using its simulated facts.
import { readFileSync } from "node:fs";
import { getDomain } from "tldts";
import { ageSignal, nameSignals, requestSignals, textSignals, type Asks } from "./rules.js";
import { SUSPICIOUS } from "./check.js";

type Example = { id: string; label: string; text: string | null; links: string[]; simulated: { domainAgeDays: number | null; pageAsksFor: Asks[] } | null };

export function evaluate() {
  const examples: Example[] = JSON.parse(readFileSync("testset/examples.json", "utf8"));
  return examples.map((e) => {
    const link = e.links[0];
    const signals = [
      ...textSignals(e.text ?? ""),
      ...(link ? nameSignals(link) : []),
      ...(link ? ageSignal(e.simulated?.domainAgeDays ?? null, getDomain(link) ?? link) : []),
      ...requestSignals(e.simulated?.pageAsksFor ?? []),
    ];
    return { id: e.id, label: e.label, flagged: signals.reduce((n, s) => n + s.weight, 0) >= SUSPICIOUS };
  });
}

if (process.argv[1]?.endsWith("evaluate.js")) {
  const results = evaluate();
  for (const label of ["scam", "genuine"]) {
    const group = results.filter((r) => r.label === label);
    console.log(`${label}: ${group.filter((r) => r.flagged).length} of ${group.length} flagged by rules alone`);
  }
  console.log("missed:", results.filter((r) => r.flagged !== (r.label === "scam")).map((r) => r.id).join(", "));
}
