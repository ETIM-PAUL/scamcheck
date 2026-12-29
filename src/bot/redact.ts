// Removes personal details before anything is saved. Numbers that help link scams
// are kept only as keyed hashes.
import { createHmac } from "node:crypto";
import type { Identifier } from "../schema.js";

export const hash = (value: string, key: string) =>
  `hmac-sha256:${createHmac("sha256", key).update(value).digest("hex")}`;

// Lengths are capped, as real addresses are, so crafted text cannot make this slow.
const EMAIL = /[\w.+-]{1,64}@[\w-]{1,63}(\.[\w-]{1,63}){1,10}/g;
// Phone, account, card and ID numbers. Money written with commas is left alone.
const LONG_NUMBER = /\+?\(?\d(?:[ \-()]{0,2}\d){8,}/g;
const CODE = /\b(otp|pin|code|password|cvv)\b(\s*(?:is|:|=)?\s*)\d{3,8}\b/gi;
const WALLET = /\b0x[0-9a-fA-F]{40}\b/g;

export function redact(text: string, key: string): { text: string; identifiers: Identifier[] } {
  const identifiers: Identifier[] = [];
  const add = (kind: Identifier["kind"], value: string) => identifiers.push({ kind, value: hash(value, key) });
  for (const [wallet] of text.matchAll(WALLET)) add("wallet", wallet.toLowerCase());
  const clean = text
    .replace(EMAIL, "[email removed]")
    .replace(CODE, "$1$2[removed]")
    .replace(LONG_NUMBER, (found) => {
      const digits = found.replace(/\D/g, "");
      // Nigerian mobile numbers, then 10-digit bank account numbers.
      if (/^(0|234)[789]\d{9}$/.test(digits)) add("phone", digits.replace(/^234/, "0"));
      else if (found.startsWith("+") && digits.length <= 15) add("phone", digits);
      else if (digits.length === 10) add("bank_account", digits);
      return "[number removed]";
    });
  return { text: clean, identifiers };
}

// Query values can carry the recipient's details, which a visit would confirm to the scammer.
export function cleanLink(link: string): string | null {
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//i.test(link) ? link : `http://${link}`);
  if (!url || !["http:", "https:"].includes(url.protocol)) return null;
  url.username = url.password = "";
  for (const [name, value] of [...url.searchParams]) {
    if (value.match(EMAIL) || value.match(LONG_NUMBER)) url.searchParams.set(name, "removed");
  }
  return url.href;
}
