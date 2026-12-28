// Scam Family Tree: which risky cases share a number, account, wallet, website or page design.
// Only counts and kinds are ever shown: another person's case stays theirs.
import { getDomain } from "tldts";
import type { Case, Identifier } from "../schema.js";

export type Strength = "strong" | "weak";
export type Link = { kind: Identifier["kind"]; cases: number; strength: Strength };
export type Family = { links: Link[]; strength: Strength | null; size: number };

// Millions of unrelated people use these, so sharing one means nothing.
export const SHARED_SITES = new Set([
  "google.com", "forms.gle", "goo.gl", "bit.ly", "tinyurl.com", "t.me", "telegram.me", "wa.me", "whatsapp.com",
  "facebook.com", "instagram.com", "tiktok.com", "x.com", "youtube.com", "youtu.be", "linkedin.com", "github.io",
  "github.com", "netlify.app", "vercel.app", "blogspot.com", "wordpress.com", "wixsite.com", "weebly.com", "pages.dev", "web.app",
]);

const WHAT: Record<Identifier["kind"], string> = {
  phone: "phone number", wallet: "wallet address", bank_account: "bank account", domain: "website", page_design: "page design",
};

function keys(record: Case): string[] {
  return record.identifiers
    .filter((i) => i.kind !== "domain" || !SHARED_SITES.has(getDomain(i.value, { allowPrivateDomains: false }) ?? i.value))
    .map((i) => `${i.kind}:${i.value}`);
}

const risky = (c: Case) => c.verdict?.risk === "high" || c.verdict?.risk === "suspicious";

export function familyOf(record: Case, others: Case[]): Family {
  const pool = others.filter((c) => c.id !== record.id && risky(c)).map((c) => ({ id: c.id, keys: new Set(keys(c)) }));

  const links: Link[] = [];
  for (const key of new Set(keys(record))) {
    const cases = pool.filter((c) => c.keys.has(key)).length;
    const kind = key.slice(0, key.indexOf(":")) as Identifier["kind"];
    // Website builders make many unrelated pages look alike.
    if (cases) links.push({ kind, cases, strength: kind === "page_design" ? "weak" : "strong" });
  }

  // The wider family: cases linked to linked cases.
  const found = new Set<string>();
  const queue = [...new Set(keys(record))];
  const seenKeys = new Set(queue);
  while (queue.length) {
    const key = queue.pop()!;
    for (const c of pool) {
      if (found.has(c.id) || !c.keys.has(key)) continue;
      found.add(c.id);
      for (const next of c.keys) if (!seenKeys.has(next)) seenKeys.add(next), queue.push(next);
    }
  }

  const strength = !links.length ? null : links.some((l) => l.strength === "strong") ? "strong" : "weak";
  return { links, strength, size: found.size };
}

export function formatFamily({ links, strength, size }: Family): string {
  if (!strength) return "";
  const lines = links.map((l) => `• Same ${WHAT[l.kind]} as ${l.cases} earlier risky case${l.cases === 1 ? "" : "s"}.`);
  const why = strength === "strong"
    ? "Strong match: these details are rarely shared by chance."
    : "Weak match: website builders can make unrelated pages look alike.";
  const wider = size > Math.max(...links.map((l) => l.cases)) ? `\nIn all, ${size} cases are connected to this one.` : "";
  return `🌳 Scam family\n${lines.join("\n")}\n${why}${wider}`;
}
