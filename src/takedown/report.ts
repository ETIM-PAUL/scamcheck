// Who can take a scam website down, and what to tell them. The person sends it; ScamCheck does not.
import { lookup } from "node:dns/promises";
import { getDomain } from "tldts";
import { AUTHORITIES } from "../bot/contacts.js";
import { defang, publicSigns } from "../naughty/entry.js";
import type { Case } from "../schema.js";

export type Abuse = { name: string; email: string };
export type Lookups = { registrar(domain: string): Promise<Abuse | null>; host(hostname: string): Promise<Abuse | null> };

type Entity = { roles?: string[]; vcardArray?: [string, [string, unknown, string, unknown][]]; entities?: Entity[] };

const field = (entity: Entity, name: string) => String(entity.vcardArray?.[1].find((v) => v[0] === name)?.[3] ?? "");

// The registry record is outside text: only a plain email address and a short name are taken from it.
export function abuseContact(entities: Entity[] = [], owner = ""): Abuse | null {
  for (const entity of entities) {
    const name = field(entity, "fn").replace(/[^\p{L}\p{N} .,&()'-]/gu, "").slice(0, 60) || owner;
    const email = field(entity, "email");
    if (entity.roles?.includes("abuse") && /^[\w.+-]{1,64}@[\w-]{1,63}(\.[\w-]{1,63}){1,5}$/.test(email)) {
      return { name: owner || name, email };
    }
    const inner = abuseContact(entity.entities, name);
    if (inner) return inner;
  }
  return null;
}

async function rdap(path: string): Promise<Abuse | null> {
  const res = await fetch(`https://rdap.org/${path}`, {
    headers: { "user-agent": "rdap-client/1.0", accept: "application/rdap+json" },
    signal: AbortSignal.timeout(10_000),
  });
  return res.ok ? abuseContact(((await res.json()) as { entities?: Entity[] }).entities) : null;
}

export const liveLookups: Lookups = {
  registrar: (domain) => rdap(`domain/${encodeURIComponent(domain)}`),
  host: async (hostname) => rdap(`ip/${encodeURIComponent((await lookup(hostname.replace(/^\[|\]$/g, ""))).address)}`),
};

export async function takedownReport(record: Case, lookups: Lookups = liveLookups): Promise<string[]> {
  const link = new URL(record.input.links[0]!);
  const domain = getDomain(link.hostname, { allowPrivateDomains: true }) ?? link.hostname;
  const [registrar, host] = await Promise.all([
    lookups.registrar(getDomain(link.hostname) ?? link.hostname).catch(() => null),
    lookups.host(link.hostname).catch(() => null),
  ]);
  const police = AUTHORITIES[0]!.lines.find((l) => l.startsWith("Email"))!.replace("Email ", "");
  const to = [
    host && `• Web host, ${host.name}: ${host.email}`,
    registrar && `• Domain company, ${registrar.name}: ${registrar.email}`,
    `• Police cybercrime centre: ${police}`,
    "• Google, so browsers warn people: https://safebrowsing.google.com/safebrowsing/report_phish/",
  ].filter(Boolean).join("\n");
  const draft = [
    `Subject: Abuse report: suspected phishing on ${defang(domain)}`,
    "",
    "Hello,",
    `I am reporting a suspected scam page: ${link.protocol.replace("http", "hxxp")}//${defang(link.host)}${link.pathname}`,
    `It was checked on ${record.verdict!.decidedAt.slice(0, 10)}. What was found:`,
    ...publicSigns(record).map((sign) => `- ${sign}`),
    "",
    "Please review it and take it down if you agree. The address is written with [.] so it cannot be opened by accident.",
  ].join("\n");
  return [
    `🛠 Help take it down (${record.id})\n\nSend the message below to:\n${to}\n\nI will keep checking the link each day and tell you if it stops opening.`,
    draft,
  ];
}
