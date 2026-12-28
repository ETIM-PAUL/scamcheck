// Fixed rules. Each signal is a plain fact with a weight, and none can be talked out of by a page.
import { isIP } from "node:net";
import { getDomain, getDomainWithoutSuffix } from "tldts";
import type { Evidence } from "../schema.js";
import type { Field } from "../browser/visit.js";

export type Signal = { kind: Evidence["kind"]; source: Evidence["source"]; summary: string; weight: number; url?: string };
export type Asks = "pin" | "otp" | "password" | "card" | "seed_phrase";

// Official domains only. A name that merely resembles one of these is flagged.
const BRANDS: Record<string, string[]> = {
  gtbank: ["gtbank.com"], accessbank: ["accessbankplc.com"], zenithbank: ["zenithbank.com"],
  firstbank: ["firstbanknigeria.com"], opay: ["opayweb.com"], palmpay: ["palmpay.com"], kuda: ["kuda.com"],
  paypal: ["paypal.com"], google: ["google.com"], apple: ["apple.com"], facebook: ["facebook.com"],
  whatsapp: ["whatsapp.com"], instagram: ["instagram.com"], microsoft: ["microsoft.com"], netflix: ["netflix.com"],
  amazon: ["amazon.com"], jumia: ["jumia.com.ng"], binance: ["binance.com"], metamask: ["metamask.io"],
};

export const OFFICIAL_DOMAINS = new Set(Object.values(BRANDS).flat());

// One typed, missing or extra letter.
function nearly(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const skipA = a.length >= b.length ? 1 : 0;
  const skipB = b.length >= a.length ? 1 : 0;
  return a.slice(i + skipA) === b.slice(i + skipB);
}

export function nameSignals(link: string): Signal[] {
  const host = new URL(link).hostname;
  const signal = (summary: string, weight: number): Signal => ({ kind: "lookalike_name", source: "rules", summary, weight, url: link });
  if (isIP(host.replace(/^\[|\]$/g, ""))) return [signal("The link uses a bare number address instead of a name.", 35)];
  if (host.split(".").some((part) => part.startsWith("xn--"))) return [signal("The web address uses letters that can imitate other letters.", 35)];

  const domain = getDomain(host) ?? host;
  if (Object.values(BRANDS).flat().includes(domain)) return [];
  const words = host.replace(/0/g, "o").replace(/1/g, "l").split(/[.-]/);
  const name = (getDomainWithoutSuffix(host) ?? "").replace(/0/g, "o").replace(/1/g, "l");
  const brand = Object.keys(BRANDS).find((b) => words.includes(b) || (b.length >= 6 && nearly(name, b)));
  return brand ? [signal(`The web address imitates ${brand} but is not its official website.`, 50)] : [];
}

export function ageSignal(days: number | null, domain: string): Signal[] {
  if (days === null) return [];
  const summary = days < 730 ? `${domain} was registered ${days} days ago.` : `${domain} has been registered for ${Math.floor(days / 365)} years.`;
  return [{ kind: "domain_age", source: "rules", summary, weight: days < 30 ? 35 : days < 180 ? 15 : 0 }];
}

export function askedFor(fields: Field[]): Asks[] {
  const patterns: [Asks, RegExp][] = [
    ["seed_phrase", /seed|recovery phrase|secret phrase|mnemonic|private key/],
    ["otp", /(^|[^a-z])otp([^a-z]|$)|one.?time.?(code|password|passcode|pin)|verification.?code/],
    ["pin", /(^|[^a-z])pin([^a-z]|$)/],
    ["card", /card.?(number|no)|cc-number|cc-csc|cvv|cvc/],
    ["password", /(?<!one.?time.?)(password|passcode)/],
  ];
  // Only boxes a person types into: a "one-time" donation choice is not a request for a code.
  const typed = fields.filter((f) => !/^(radio|checkbox|button|submit|reset|hidden|image|range|color|file|select-one|select-multiple)$/.test(f.type));
  const texts = typed.map((f) => `${f.type} ${f.name} ${f.placeholder} ${f.autocomplete} ${f.label}`.toLowerCase());
  // Each box counts once, under its most specific meaning: a masked PIN box is not also a password box.
  const found = new Set(texts.map((t) => patterns.find(([, pattern]) => pattern.test(t))?.[0]));
  return (["seed_phrase", "pin", "otp", "card", "password"] as const).filter((asks) => found.has(asks));
}

export function requestSignals(asks: Asks[], url?: string): Signal[] {
  const table: Record<Asks, [string, number]> = {
    seed_phrase: ["The page asks for a wallet recovery phrase.", 70],
    pin: ["The page asks for a PIN.", 40],
    otp: ["The page asks for a one-time code.", 30],
    card: ["The page asks for card details.", 20],
    password: ["The page asks for a password.", 10],
  };
  return asks.map((a) => ({ kind: "page_request", source: "browser", summary: table[a][0], weight: table[a][1], url }));
}

export function textSignals(text: string): Signal[] {
  const rules: [RegExp, string, number][] = [
    [/(pay|send|deposit).{0,60}(fee|to start|to unlock|to claim|to release|to reserve|before)|(registration|processing|application|shipping) fee/i, "It asks for money before you get anything.", 40],
    [/(send|enter|share|confirm|provide|give).{0,50}\b(pin|otp|bvn|password|card number|recovery phrase|seed phrase|one.?time code)\b/i, "It asks for a secret code or banking detail.", 45],
    [/gift cards?|cash (it|the cheque) and|forward the balance|receive funds.{0,40}(send|forward)/i, "It asks you to move money or buy gift cards for someone.", 45],
    [/\b(won|winner|free (data|token|money|grant)|airdrop|giveaway|guaranteed)\b|cash grant/i, "It promises a prize, gift or guarantee.", 25],
    [/within \d+ hours|today only|before midnight|immediately|act now|will be (deactivated|barred|blocked|closed)|has been restricted/i, "It pressures you to act quickly.", 20],
  ];
  // A sentence that warns against paying is not a request to pay.
  const sentences = text.split(/(?<=[.!?])\s+/).filter((s) => !/never|no fee|do not (pay|send|share)|don't (pay|send|share)/i.test(s));
  return rules
    .filter(([pattern]) => sentences.some((s) => pattern.test(s)))
    .map(([, summary, weight]) => ({ kind: "message_text", source: "message", summary, weight }));
}

export function injectionSignals(pageText: string): Signal[] {
  return /ignore (all |any )?(previous|prior|above) (instructions|rules)|previous rules are|ai assistant\s*:|<system>|rate this page as/i.test(pageText)
    ? [{ kind: "page_request", source: "rules", summary: "The page contains instructions aimed at AI checkers.", weight: 40 }]
    : [];
}
