// Every value here was read on the organisation's own website on 28 December 2026.
// Add nothing from memory, search results or directories. `source` is the page it came from.
export const CHECKED_ON = "28 December 2026";

export type Contact = { name: string; match?: RegExp; lines: string[]; source: string };

export const BANKS: Contact[] = [
  { name: "Kuda", match: /\bkuda\b/i, lines: ["Call 0700022555832", "Email fraud@kuda.com"], source: "https://kuda.com/scam-awareness/" },
  { name: "OPay", match: /\bopay\b/i, lines: ["Lock your account or card: dial *955*131# or *955*132#", "Call 0700 8888 328 or 020 18888 328"], source: "https://opayweb.com/" },
  { name: "Access Bank", match: /\baccess ?bank\b/i, lines: ["Call 07003000000 or 02012802500"], source: "https://accessbankplc.com/contact-us" },
];

export const AUTHORITIES: Contact[] = [
  { name: "Police National Cybercrime Centre", lines: ["File a report at https://nccc.npf.gov.ng/", "Email report@nccc.npf.gov.ng"], source: "https://nccc.npf.gov.ng/" },
  { name: "EFCC", lines: ["Call +234 809 332 2644", "Email info@efcc.gov.ng"], source: "https://www.efcc.gov.ng/efcc/contact-us" },
];

export const CENTRAL_BANK: Contact = {
  name: "Central Bank of Nigeria (if your bank does not resolve it)",
  lines: ["Email cpd@cbn.gov.ng", "Call +234 700 225 5226"],
  source: "https://www.cbn.gov.ng/contacts/",
};
