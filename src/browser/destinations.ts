// Where would typed details go? Read from the page's own forms and code; nothing is sent to find out.
// Only the kind of place and its website are kept: never a token, key or address found in the code.
import { getDomain } from "tldts";

export type Destination = { kind: "telegram" | "discord" | "form_service" | "google_script" | "email" | "other_site"; host: string };
export type Clues = { actions: string[]; code: string[] };

export const MAX_SCRIPTS = 20;
export const MAX_SCRIPT = 300_000;

const SERVICES: [Destination["kind"], RegExp][] = [
  ["telegram", /api\.telegram\.org\/bot/i],
  ["discord", /discord(?:app)?\.com\/api\/webhooks/i],
  ["google_script", /script\.google\.com\/macros/i],
  ["form_service", /\b(formspree\.io|formsubmit\.co|web3forms\.com|getform\.io|emailjs\.com)\b/i],
];
const HOSTS: Record<string, string> = { telegram: "api.telegram.org", discord: "discord.com", google_script: "script.google.com" };

export function findDestinations(pageUrl: string, { actions, code }: Clues): Destination[] {
  const found = new Map<string, Destination>();
  const add = (kind: Destination["kind"], host: string) => found.set(`${kind}:${host}`, { kind, host });
  for (const text of [...actions, ...code]) {
    for (const [kind, pattern] of SERVICES) {
      const match = pattern.exec(text);
      if (match) add(kind, HOSTS[kind] ?? match[1]!.toLowerCase());
    }
  }
  const own = (url: URL) => getDomain(url.hostname) ?? url.hostname;
  for (const action of actions) {
    const to = URL.parse(action, pageUrl);
    if (!to) continue;
    if (to.protocol === "mailto:") add("email", "");
    else if (/^https?:$/.test(to.protocol) && own(to) !== own(new URL(pageUrl)) && !SERVICES.some(([, p]) => p.test(action))) {
      add("other_site", to.hostname.slice(0, 100));
    }
  }
  return [...found.values()].slice(0, 4);
}
