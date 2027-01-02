// Who can take a scam website down, and what to tell them. mail.ts sends it, if the reviewer approves.
import { lookup } from "node:dns/promises";
import { getDomain } from "tldts";
import { AUTHORITIES } from "../bot/contacts.js";
import { redact } from "../bot/redact.js";
import { defang, publicSigns } from "../naughty/entry.js";
import type { Case } from "../schema.js";

export type Abuse = { name: string; email: string };
export type Letter = { subject: string; text: string };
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

export async function contactsFor(record: Case, lookups: Lookups) {
  const { hostname } = new URL(record.input.links[0]!);
  const [registrar, host] = await Promise.all([
    lookups.registrar(getDomain(hostname) ?? hostname).catch(() => null),
    lookups.host(hostname).catch(() => null),
  ]);
  return { registrar, host };
}

// A scam link can name the person it was sent to, in plain sight or as a long code.
function safePath(path: string): string {
  const parts = path.split("/").map((part) => {
    let plain = part;
    try {
      plain = decodeURIComponent(part);
    } catch { /* not encoded properly, so it is judged as written */ }
    const personal = redact(plain, "").text !== plain || (/[\w+=-]{16,}/.test(plain) && /\d/.test(plain) && /[a-z]/i.test(plain));
    return personal ? "[removed]" : part;
  });
  const safe = parts.join("/");
  return safe.length > 200 ? `${safe.slice(0, 200)}...` : safe;
}

export function letterFor(record: Case): Letter {
  const link = new URL(record.input.links[0]!);
  const domain = getDomain(link.hostname, { allowPrivateDomains: true }) ?? link.hostname;
  return {
    subject: `Abuse report: suspected phishing on ${defang(domain)}`,
    text: [
      "Hello,",
      `I am reporting a suspected scam page: ${link.protocol.replace("http", "hxxp")}//${defang(link.host)}${safePath(link.pathname)}`,
      `It was checked on ${record.verdict!.decidedAt.slice(0, 10)}. What was found:`,
      ...publicSigns(record).map((sign) => `- ${sign}`),
      "",
      "Please review it and take it down if you agree. The address is written with [.] so it cannot be opened by accident.",
    ].join("\n"),
  };
}

// `offer` adds the choice to have ScamCheck email it.
export async function takedownReport(record: Case, lookups: Lookups = liveLookups, offer = false): Promise<string[]> {
  const { registrar, host } = await contactsFor(record, lookups);
  const police = AUTHORITIES[0]!.lines.find((l) => l.startsWith("Email"))!.replace("Email ", "");
  const to = [
    host && `• Web host, ${host.name}: ${host.email}`,
    registrar && `• Domain company, ${registrar.name}: ${registrar.email}`,
    `• Police cybercrime centre: ${police}`,
    "• Google, so browsers warn people: https://safebrowsing.google.com/safebrowsing/report_phish/",
  ].filter(Boolean).join("\n");
  const { subject, text } = letterFor(record);
  const ask = offer ? `\n\nOr I can email the web host and domain company for you, after a person checks it. Nothing about you is included. Send:\n/request ${record.id}` : "";
  return [
    `🛠 Help take it down (${record.id})\n\nSend the message below to:\n${to}${ask}\n\nI will keep checking the link each day and tell you if it stops opening.`,
    `Subject: ${subject}\n\n${text}`,
  ];
}
