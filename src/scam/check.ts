// Gathers evidence about a case and decides. Rules and model score separately;
// the higher one wins, so a page that fools the model cannot lower the rules' score.
import { getDomain } from "tldts";
import type { Case, Evidence, Risk, Screenshot, Verdict } from "../schema.js";
import { AUTHORITIES, BANKS, CENTRAL_BANK } from "../bot/contacts.js";
import { hash, redact } from "../bot/redact.js";
import { defangNames } from "../naughty/entry.js";
import { ageSignal, askedFor, injectionSignals, nameSignals, requestSignals, textSignals, type Signal } from "./rules.js";
import type { Destination } from "../browser/destinations.js";
import type { Sources, Visit } from "./sources.js";

export const HIGH = 70;
export const SUSPICIOUS = 35;
const DEADLINE_MS = 80_000; // the plan allows 90 seconds

const NEXT_STEPS: Record<Risk, string[]> = {
  high: ["Do not pay, sign in or enter any code.", "If it names a company, contact them using details from their official website.", "If you already paid or shared details, send /paid now."],
  suspicious: ["Do not pay or share details until you have confirmed who sent this.", "Contact the company using details from its official website."],
  no_warning_signs: ["Still check who you are dealing with before you pay or sign in."],
  not_enough_information: ["Treat it with care until it can be checked.", "Send the link or the message text if you have it."],
};

function destinationSignal({ kind, host }: Destination, url: string): Signal {
  const [where, weight] = ({
    telegram: ["a private Telegram bot", 60],
    discord: ["a private Discord channel", 60],
    email: ["an email inbox", 35],
    google_script: ["someone's own Google script", 35],
    form_service: [`${host}, a general-purpose form collector`, 35],
    other_site: [`a different website, ${host}`, 25],
  } as const)[kind];
  return { kind: "data_destination", source: "browser", summary: `The page's code is set to send what you type to ${where}.`, weight, url };
}

const within = <T>(ms: number, work: Promise<T>): Promise<T> => {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("took too long")), ms)))])
    .finally(() => clearTimeout(timer));
};

// Scam pages quote real helplines to look genuine. Those must not link them to anything.
export const officialNumbers = (key: string) =>
  new Set([...BANKS, ...AUTHORITIES, CENTRAL_BANK].flatMap((c) => redact(c.lines.join("\n"), key).identifiers.map((i) => i.value)));

export async function check(
  record: Case,
  sources: Sources,
  { key, pastHighRisk = () => false, deadlineMs = DEADLINE_MS }: { key: string; pastHighRisk?: (value: string) => boolean; deadlineMs?: number },
): Promise<{ record: Case; screenshots: string[]; replay: string | null; visit: Visit | null }> {
  const started = Date.now();
  const left = () => Math.max(1, deadlineMs - (Date.now() - started));
  const tried = async <T>(work: () => Promise<T>, limit = left()): Promise<T | null> => {
    try {
      return await within(Math.min(limit, left()), work());
    } catch (error) {
      console.error("lookup failed:", error instanceof Error ? error.message : "unknown");
      return null;
    }
  };

  const signals: Signal[] = [];
  const checked: string[] = [];
  const screenshots: Screenshot[] = [];
  const images: string[] = [];
  const link = record.input.links[0];
  const text = (record.input.text ?? "").replaceAll("[link]", "").trim();
  let visit: Visit | null = null;
  let domainKnown = false;

  if (text) {
    const found = textSignals(text);
    // The model must cite evidence for a reason, so the message itself counts when no rule fired.
    signals.push(...(found.length ? found : [{ kind: "message_text" as const, source: "message" as const, summary: "The words of the message.", weight: 0 }]));
    checked.push("Message wording");
  }

  if (link) {
    const host = new URL(link).hostname;
    const domain = getDomain(host) ?? host;
    const [page, age, results] = await Promise.all([
      tried(() => sources.visit(link), 45_000),
      tried(() => sources.domainAgeDays(domain), 12_000),
      tried(() => sources.search(`"${domain}" scam OR review`), 20_000),
    ]);
    signals.push(...nameSignals(link), ...ageSignal(age, domain));
    checked.push("Name similarity");
    domainKnown = age !== null;
    if (domainKnown) checked.push("Domain age");

    if (page && !page.error) {
      visit = page;
      checked.push("What the page asks for", "Redirects");
      const asks = askedFor(page.fields);
      // Where details would go only matters on a page that asks for some.
      if (asks.length) signals.push(...(page.destinations ?? []).map((d) => destinationSignal(d, link)));
      signals.push(...requestSignals(asks, link), ...injectionSignals(`${page.title}\n${page.text}`));
      const end = page.finalUrl ? new URL(page.finalUrl) : null;
      if (end && (getDomain(end.hostname) ?? end.hostname) !== domain) {
        signals.push({ kind: "redirect", source: "browser", summary: `The link ends up on a different website, ${end.hostname}.`, weight: 10 });
        signals.push(...nameSignals(end.href));
      }
      page.shots.slice(0, 4).forEach((shot, i) => {
        images.push(shot.image);
        screenshots.push({ id: `s${i + 1}`, file: `screenshots/${record.id}/${i + 1}.png`, caption: shot.caption, asksFor: shot.asks, takenAt: new Date().toISOString() });
      });
    } else {
      signals.push({ kind: "visit_failed", source: "browser", summary: "The page could not be opened.", weight: 0, url: link });
    }
    if (page?.downloads.length) signals.push({ kind: "page_request", source: "browser", summary: "The link tries to download a file to your device.", weight: 35 });
    if (page?.blocked.some((b) => !b.endsWith(":80") && !b.endsWith(":443"))) {
      signals.push({ kind: "page_request", source: "browser", summary: "The page tried to reach an unusual or private address.", weight: 20 });
    }

    if (results) {
      checked.push("Web search");
      for (const r of results.slice(0, 5)) {
        // Shown to the model as evidence; it carries no rule weight, since anyone can publish a page.
        signals.push({ kind: "web_result", source: "firecrawl", summary: `${r.title}: ${r.description}`.slice(0, 300), weight: 0 });
      }
    }
  }

  // Numbers and wallets printed on the page, and how it is built, help find its relatives.
  const identifiers = [...record.identifiers];
  if (visit) {
    identifiers.push(...redact(visit.text, key).identifiers.filter((i) => i.kind === "phone" || i.kind === "wallet"));
    // Too few parts to tell one page from another.
    if (visit.design.length >= 10) identifiers.push({ kind: "page_design", value: hash([...visit.design].sort().join(), key) });
  }
  const unique = [...new Map(identifiers.map((i) => [`${i.kind}:${i.value}`, i])).values()];

  const official = officialNumbers(key);
  const known = record.identifiers.filter((i) => !official.has(i.value) && pastHighRisk(i.value));
  if (known.length) signals.push({ kind: "past_case", source: "database", summary: "An earlier high risk case used the same details.", weight: 45 });
  if (record.identifiers.length) checked.push("Earlier cases");

  const collectedAt = new Date().toISOString();
  const evidence: Evidence[] = signals.map(({ weight, url, ...s }, i) => ({ id: `e${i + 1}`, ...s, ...(url && { url }), collectedAt }));
  const ruleScore = evidence.length ? Math.min(100, signals.reduce((sum, s) => sum + s.weight, 0)) : null;

  let answer = null;
  if (text || visit) {
    const material = JSON.stringify({ message: text, evidence: evidence.map(({ id, summary }) => ({ id, summary })), page: visit && { title: visit.title, text: redact(visit.text.slice(0, 6000), key).text } });
    // Angle brackets are escaped so the material cannot close its own tag.
    answer = await tried(() => sources.model(`<material>\n${material.replaceAll("<", "\\u003c")}\n</material>`), 35_000);
  }
  const modelScore = answer ? Math.max(0, Math.min(100, Math.round(answer.score))) : null;
  if (modelScore !== null) checked.push("AI review");

  const score = Math.max(ruleScore ?? 0, modelScore ?? 0);
  // "No warning signs" needs something to have actually been looked at.
  const looked = link ? visit !== null && (modelScore !== null || domainKnown) : modelScore !== null;
  const risk: Risk = score >= HIGH ? "high" : score >= SUSPICIOUS ? "suspicious" : looked ? "no_warning_signs" : "not_enough_information";

  const reasons: Verdict["reasons"] = [];
  if (score >= SUSPICIOUS) {
    signals.forEach((s, i) => s.weight > 0 && reasons.push({ text: s.summary, evidenceIds: [`e${i + 1}`] }));
    if ((modelScore ?? 0) >= SUSPICIOUS) {
      const ids = new Set(evidence.map((e) => e.id));
      for (const r of answer!.reasons.slice(0, 3)) {
        // A hostile page must not be able to put its own link or number into our reply.
        const clean = redact(r.text, key).text.replace(/\b(https?:\/\/|www\.)\S+/gi, "[link]").slice(0, 200);
        const evidenceIds = r.evidenceIds.filter((id) => ids.has(id));
        if (clean && evidenceIds.length) reasons.push({ text: clean, evidenceIds });
      }
    }
  }

  return {
    record: {
      ...record,
      identifiers: unique,
      status: "decided",
      evidence,
      screenshots,
      verdict: {
        risk, ruleScore, modelScore, reasons: reasons.slice(0, 5),
        checked: checked.length ? checked : ["Nothing could be checked"],
        nextSteps: NEXT_STEPS[risk], decidedAt: new Date().toISOString(),
      },
    },
    screenshots: images,
    replay: visit?.replay ?? null,
    visit,
  };
}

const TITLES: Record<Risk, string> = {
  high: "🔴 High risk", suspicious: "🟠 Suspicious",
  no_warning_signs: "⚪ No warning signs found", not_enough_information: "❔ Not enough information",
};

export function formatVerdict(record: Case): string {
  const { id } = record;
  const v = record.verdict!;
  const list = (items: string[]) => items.map((i) => `• ${i}`).join("\n");
  const goes = record.evidence.filter((e) => e.kind === "data_destination").map((e) => e.summary);
  const why = v.reasons.map((r) => r.text).filter((text) => !goes.includes(text));
  return [
    `${TITLES[v.risk]} (${id})`,
    goes.length ? `📤 Where your details would go:\n${list(goes.map(defangNames))}` : "",
    why.length ? `Why:\n${list(why.map(defangNames))}` : "",
    `Checked: ${v.checked.join(", ")}.`,
    `What to do:\n${list(v.nextSteps)}`,
  ].filter(Boolean).join("\n\n");
}
