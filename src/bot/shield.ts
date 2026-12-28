// Family Shield: two people pair with a one-time code and are told each other's risk level,
// never the message. Both must agree, and either can stop it at any time.
import { randomInt } from "node:crypto";
import type { Risk } from "../schema.js";
import { hash } from "./redact.js";
import type { Store } from "./store.js";

export const CODE_MINUTES = 10;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no look-alike characters

export type Person = { user: string; chatId: number; name: string };
export type Answer = { text: string; notify?: { chatId: number; text: string } };

const SHARED = "Each of you will be told when the other gets a High risk or Suspicious result. Only the risk level is shared, never the message. Either of you can send /leave at any time.";

// The name is shown once, to the person deciding whether to accept.
const tidy = (name: string) => name.replace(/[^\p{L}\p{M}\p{N} '-]/gu, "").trim().slice(0, 30) || "Someone";

export function family(command: string, arg: string, me: Person, store: Store, key: string, bot: string, now: number): Answer {
  const partner = store.partnerOf(me.user);

  if (command === "/leave") {
    const left = store.unpair(me.user);
    return left
      ? { text: "Family Shield is off. No more alerts will be sent either way.", notify: { chatId: left.chatId, text: "Your Family Shield partner has ended the pairing. No more alerts will be sent either way." } }
      : { text: "You are not paired with anyone. Any code or request of yours has been cancelled." };
  }
  if (partner) return { text: "Family Shield is on. Send /leave to stop it." };

  if (command === "/family") {
    const code = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
    store.invite(hash(code, key), me, now + CODE_MINUTES * 60_000);
    const link = bot ? `\nor open https://t.me/${bot}?start=join_${code}` : "";
    return { text: `Family Shield\n${SHARED}\n\nAsk your relative to send me:\n/join ${code}${link}\n\nThe code works once, for ${CODE_MINUTES} minutes. I will ask you to confirm who joined.` };
  }
  if (command === "/join") {
    const owner = store.requestJoin(hash(arg.toUpperCase(), key), me, now);
    if (!owner) return { text: "That code does not work. Ask for a new one." };
    return {
      text: `${SHARED}\n\nI have asked them to confirm. Nothing is shared until they do. Send /leave to cancel.`,
      notify: { chatId: owner, text: `${tidy(me.name)} used your code.\n${SHARED}\n\n/accept - pair with them\n/decline - refuse (do this if you do not know them)` },
    };
  }
  const joiner = store.answerJoin(me.user, command === "/accept", now);
  if (!joiner) return { text: "There is no request waiting. Send /family to make a new code." };
  return command === "/accept"
    ? { text: "Family Shield is on. Send /leave to stop it.", notify: { chatId: joiner, text: "They accepted. Family Shield is on. Send /leave to stop it." } }
    : { text: "Declined. Nothing will be shared.", notify: { chatId: joiner, text: "They declined. Nothing will be shared." } };
}

// What the partner hears: the level and nothing else.
export function alertFor(user: string, risk: Risk, store: Store): { chatId: number; text: string } | null {
  const partner = risk === "high" || risk === "suspicious" ? store.partnerOf(user) : null;
  if (!partner) return null;
  const level = risk === "high" ? "🔴 High risk" : "🟠 Suspicious";
  return {
    chatId: partner.chatId,
    text: `Family Shield: your partner just received a ${level} result. Call them before they pay or share anything. Send /leave to stop these alerts.`,
  };
}
