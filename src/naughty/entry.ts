// What may be published about a website. Built only from fixed rule wording:
// no message text, search results or AI reasons, any of which could carry a person's details.
import { getDomain, parse } from "tldts";
import { SHARED_SITES } from "../family/tree.js";
import { OFFICIAL_DOMAINS } from "../scam/rules.js";
import type { Case, Evidence } from "../schema.js";

export type Entry = { id: string; domain: string; signs: string[]; firstSeen: string; approvedAt: string; image: boolean };

const PUBLIC_KINDS: Evidence["kind"][] = ["lookalike_name", "domain_age", "page_request", "data_destination", "redirect", "message_text"];

export const defang = (domain: string) => domain.replaceAll(".", "[.]");
// Every website name in a sentence, so that none can be tapped.
export const defangNames = (text: string) =>
  text.replace(/(?<![\w.-])(?:[a-z0-9-]{1,63}\.){1,10}[a-z]{2,63}/gi, (name) => (parse(name).isIcann ? defang(name) : name));

// The website a case is about, if it is one that may be listed.
export function listableDomain(record: Case): string | null {
  const link = record.input.links[0];
  if (!link || record.verdict?.risk !== "high") return null;
  const host = new URL(link).hostname;
  // With private domains, one person's page on a shared host counts as its own website.
  const domain = getDomain(host, { allowPrivateDomains: true });
  if (!domain || SHARED_SITES.has(domain) || OFFICIAL_DOMAINS.has(domain)) return null;
  return domain;
}

export function publicSigns(record: Case): string[] {
  const signs = record.evidence.filter((e) => PUBLIC_KINDS.includes(e.kind) && (e.source === "rules" || e.source === "browser" || e.source === "message"))
    .map((e) => e.summary);
  return signs.length ? [...new Set(signs)] : ["Rated high risk by automated checks."];
}
