// "I already paid": fixed steps, no AI and no lookups, so they arrive at once.
import type { Case } from "../schema.js";
import { AUTHORITIES, BANKS, CENTRAL_BANK, CHECKED_ON, type Contact } from "./contacts.js";

export type Method = "bank" | "card" | "crypto" | "password";

const STEPS: Record<Method, { title: string; steps: string[] }> = {
  bank: {
    title: "You sent a bank transfer",
    steps: [
      "Call your bank NOW. Say it was fraud and ask them to recall the money and flag the receiving account.",
      "Give them the amount, the time and the account you sent to.",
      "Save receipts, chats and screenshots. Do not delete the conversation.",
    ],
  },
  card: {
    title: "You paid or entered card details",
    steps: [
      "Block the card NOW, in your banking app or by calling your bank.",
      "Ask your bank to dispute the payment, and check for charges you do not recognise.",
      "Ask for a new card. Change the PIN if you shared it.",
    ],
  },
  crypto: {
    title: "You sent crypto or connected a wallet",
    steps: [
      "If you shared a recovery phrase or private key, move what is left to a NEW wallet now, from a device you trust.",
      "If you approved a token or signed a request, revoke that approval in your wallet.",
      "A crypto payment usually cannot be reversed. If it went through an exchange, report it to them with the transaction ID.",
    ],
  },
  password: {
    title: "You shared a password, PIN or code",
    steps: [
      "Change that password NOW, by opening the real app or website yourself.",
      "Change it everywhere else you used it, and turn on two-step sign-in.",
      "If it was a bank PIN or one-time code, call your bank and ask them to secure the account.",
    ],
  },
};

const WARNING = "Do not send any more money, even to \"release\" or \"recover\" it. Anyone offering to get it back for a fee is another scam.";
const MENU = "What happened? Tap one:\n/bank - I sent a bank transfer\n/card - I paid or entered a card\n/crypto - crypto or wallet\n/password - I shared a password, PIN or code";

// Only the person's own words should count: a forwarded scam may well say "I have paid".
export function saysTheyPaid(text: string): boolean {
  return text.length < 200 && !/https?:\/\//i.test(text) &&
    /\bi(['’]ve| have| don)?( already| just)? (paid|sent (them|him|her|the money|money)|transferred|been scammed|gave (them|him|her) my|shared my|entered my)\b|\bi don pay\b|\bthey (don )?scam(med)? me\b/i.test(text);
}

export function methodIn(text: string): Method | null {
  if (/crypto|wallet|usdt|bitcoin|seed phrase|recovery phrase/i.test(text)) return "crypto";
  if (/\bcard\b/i.test(text)) return "card";
  if (/password|\bpin\b|\botp\b|\bcode\b|\bbvn\b/i.test(text)) return "password";
  if (/transfer|account|\bbank\b|opay|kuda|palmpay/i.test(text)) return "bank";
  return null;
}

const contact = (c: Contact) => `${c.name}: ${c.lines.join("; ")}\n  from ${c.source}`;

export function urgentSteps(method: Method | null, text = ""): string {
  if (!method) {
    return [`Act quickly. If money or bank details are involved, call your bank NOW.`, WARNING, MENU].join("\n\n");
  }
  const { title, steps } = STEPS[method];
  const named = BANKS.filter((b) => b.match!.test(text));
  const banks = method === "crypto" ? [] : named.length ? named : BANKS;
  return [
    `🚨 ${title}. Do this now:`,
    steps.map((s, i) => `${i + 1}. ${s}`).join("\n"),
    WARNING,
    banks.length ? `Your bank:\n${banks.map(contact).join("\n")}\nAny other bank: use the number on the back of your card or on the bank's official website.` : "",
    `Report it:\n${[...AUTHORITIES, ...(method === "crypto" ? [] : [CENTRAL_BANK])].map(contact).join("\n")}`,
    `Contacts checked ${CHECKED_ON}. A report you can copy follows.`,
  ].filter(Boolean).join("\n\n");
}

// The person fills the blanks: we do not keep the numbers that would go in them.
export function draftReport(method: Method, latest?: Case): string {
  const what = { bank: "a bank transfer", card: "a card payment", crypto: "a crypto payment or wallet approval", password: "sharing my sign-in or banking details" }[method];
  return [
    "Subject: Urgent fraud report",
    "",
    `I believe I was deceived into ${what}. Please act on this urgently: stop or reverse any transaction you can, and flag the receiving party.`,
    "",
    "My name: [your name]",
    "My account or wallet: [account or wallet]",
    "Amount: [amount]",
    "Date and time: [when it happened]",
    "Sent to: [their account, wallet or phone number]",
    "Transaction reference: [reference or ID]",
    `Website or link: ${latest?.input.links[0] ?? "[link, if any]"}`,
    "What happened: [a few sentences]",
    "",
    "I have kept the receipts and messages and can send them.",
  ].join("\n");
}
