// Groups approved scam websites that look run by the same people, and words one report per
// company that can act. Evidence comes from our own visit to the site, never from a user's case.
import { randomUUID } from "node:crypto";
import { getDomain } from "tldts";
import type { Store } from "../bot/store.js";
import { ALIKE, wording, type Index } from "../family/similar.js";
import { SHARED_SITES } from "../family/tree.js";
import { defang, listableDomain, publicSigns } from "../naughty/entry.js";
import { check, officialNumbers } from "../scam/check.js";
import type { Sources } from "../scam/sources.js";
import type { Case } from "../schema.js";
import type { Lookups } from "../takedown/report.js";

export type Site = {
  id: string; // the Naughty List entry
  domain: string;
  record: Case;
  sendsTo: string[]; // other websites its forms or code send details to
  alike: string[]; // entries whose pages are worded like this one
};
export type Campaign = { id: string; sites: Site[]; why: string[] };
export type Report = { name: string; email: string; text: string };

export const PAGES = "pages";

// Visits an approved website and keeps what it shows. False if it did not open.
export async function collect(entry: { id: string; domain: string }, store: Store, sources: Sources, key: string, index?: Index): Promise<boolean> {
  const reported = store.riskyCases().find((c) => listableDomain(c) === entry.domain)?.input.links[0];
  const link = new URL(reported ?? `https://${entry.domain}/`);
  // The rest of a link can name the person it was sent to.
  link.search = link.hash = "";
  const blank: Case = {
    id: `site_${randomUUID().slice(0, 8)}`, status: "open", createdAt: new Date().toISOString(),
    input: { type: "link", text: null, links: [link.href], language: "en" },
    identifiers: [], evidence: [], screenshots: [], verdict: null, alerts: [],
  };
  const { record, screenshots, replay, visit } = await check(blank, sources, { key });
  if (!visit) return false;
  const site: Site = {
    id: entry.id, domain: entry.domain, record, alike: [],
    sendsTo: [...new Set((visit.destinations ?? []).filter((d) => d.kind === "other_site" && !SHARED_SITES.has(getDomain(d.host) ?? d.host)).map((d) => d.host))],
  };
  const words = index && wording(record, visit.text, key);
  if (index && words) {
    try {
      const vector = (await index.embed([words]))[0]!;
      site.alike = (await index.search(vector, PAGES)).filter((m) => m.id !== site.id && m.score >= ALIKE).map((m) => m.id);
      await index.save([{ id: site.id, vector }], PAGES);
    } catch (error) {
      console.error("page wording not compared:", error instanceof Error ? error.message : "unknown");
    }
  }
  // False if the entry was taken off the list while we were looking.
  if (store.saveSite(site, screenshots, replay)) return true;
  store.queueUnindex(site.id);
  return false;
}

const values = (site: Site, kind: string) => site.record.identifiers.filter((i) => i.kind === kind).map((i) => i.value);

// Why two sites look related. One strong sign is enough, or two weak ones.
export function linked(a: Site, b: Site, official: Set<string>): string[] {
  const share = (kind: string) => values(a, kind).some((v) => !official.has(v) && values(b, kind).includes(v));
  const strong = [
    share("phone") && "the same phone number",
    share("wallet") && "the same wallet address",
    a.sendsTo.some((host) => b.sendsTo.includes(host)) && "details sent to the same website",
  ].filter((s) => s !== false);
  const weak = [
    share("page_design") && "the same page design",
    (a.alike.includes(b.id) || b.alike.includes(a.id)) && "similar wording",
  ].filter((s) => s !== false);
  return strong.length || weak.length > 1 ? [...strong, ...weak] : [];
}

// Sites joined directly or through each other. `sites` must be oldest first, so a campaign keeps its name as it grows.
export function campaignsOf(sites: Site[], key: string): Campaign[] {
  const official = officialNumbers(key);
  const left = [...sites];
  const campaigns: Campaign[] = [];
  while (left.length) {
    const group = [left.shift()!];
    const why = new Set<string>();
    for (let i = 0; i < group.length; i++) {
      for (const other of [...left]) {
        const reasons = linked(group[i]!, other, official);
        if (!reasons.length) continue;
        reasons.forEach((r) => why.add(r));
        group.push(other);
        left.splice(left.indexOf(other), 1);
      }
    }
    if (group.length > 1) campaigns.push({ id: group[0]!.id.replace(/^n_/, "c_"), sites: group, why: [...why] });
  }
  return campaigns;
}

export const summary = ({ id, sites, why }: Campaign) => [
  `Campaign ${id}: ${sites.length} websites that look related`,
  `They share ${why.join(", ")}.`,
  ...sites.map((s) => [
    `${defang(s.domain)} (checked ${s.record.verdict!.decidedAt.slice(0, 10)})`,
    ...publicSigns(s.record).map((sign) => `- ${sign}`),
  ].join("\n")),
].join("\n\n");

const address = (site: Site) => {
  const link = new URL(site.record.input.links[0]!);
  return `${link.protocol.replace("http", "hxxp")}//${defang(link.host)}${link.pathname}`;
};

// The public registry turns away some requests when several arrive together.
async function persist<T>(look: () => Promise<T | null>, waitMs: number): Promise<T | null> {
  for (let tries = 0; tries < 3; tries++) {
    if (tries) await new Promise((done) => setTimeout(done, waitMs * tries));
    const found = await look().catch(() => null);
    if (found) return found;
  }
  return null;
}

// One draft for each web host or domain company, naming every site it can act on.
export async function reportsFor({ id, sites, why }: Campaign, lookups: Lookups, waitMs = 1500): Promise<{ reports: Report[]; missing: string[] }> {
  // Sites often share a company, so each one is looked up once.
  const asked = new Map<string, ReturnType<Lookups["host"]>>();
  const once = (name: string, look: () => ReturnType<Lookups["host"]>) => {
    if (!asked.has(name)) asked.set(name, persist(look, waitMs));
    return asked.get(name)!;
  };
  const missing: string[] = [];
  const found = await Promise.all(sites.map(async (site) => {
    const host = new URL(site.record.input.links[0]!).hostname;
    const domain = getDomain(host) ?? host;
    const [web, registrar] = await Promise.all([once(`host ${host}`, () => lookups.host(host)), once(`domain ${domain}`, () => lookups.registrar(domain))]);
    if (!web) missing.push(`the web host of ${defang(site.domain)}`);
    if (!registrar) missing.push(`the domain company of ${defang(site.domain)}`);
    return { site, contacts: [web, registrar].filter((c) => c !== null) };
  }));
  const byEmail = new Map<string, { name: string; sites: Set<Site> }>();
  for (const { site, contacts } of found) {
    for (const { name, email } of contacts) {
      const known = byEmail.get(email.toLowerCase()) ?? { name, sites: new Set() };
      byEmail.set(email.toLowerCase(), { name: known.name, sites: known.sites.add(site) });
    }
  }
  const reports = [...byEmail].map(([email, { name, sites: theirs }]) => ({
    name, email,
    text: [
      `Subject: Abuse report: ${theirs.size} suspected scam website${theirs.size === 1 ? "" : "s"} (${id})`,
      "Hello,",
      `I am reporting ${theirs.size === 1 ? "a suspected scam website" : `${theirs.size} suspected scam websites`} on your service. ${theirs.size === 1 ? "It appears" : "They appear"} to be part of a group of ${sites.length} that share ${why.join(", ")}.`,
      ...[...theirs].map((s) => [address(s), ...publicSigns(s.record).map((sign) => `- ${sign}`)].join("\n")),
      "Please review and take down what you agree is abusive. Addresses are written with [.] so they cannot be opened by accident.",
    ].join("\n\n"),
  }));
  return { reports, missing };
}
