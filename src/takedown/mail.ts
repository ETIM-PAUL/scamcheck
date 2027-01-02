// Emails a takedown report once the reviewer has approved it. Nothing here runs on a user's word alone.
import { createHash } from "node:crypto";
import { getDomain } from "tldts";
import type { Store } from "../bot/store.js";
import { connector } from "../gateway.js";
import { defang, listableDomain } from "../naughty/entry.js";
import type { Case } from "../schema.js";
import { contactsFor, letterFor, liveLookups, type Abuse, type Letter, type Lookups } from "./report.js";

export type Email = { from: string; replyTo: string; to: string; subject: string; text: string };
export type Ask = { do: "request" | "send" | "skip" | "test"; id: string; record?: Case };
export type Message = { chatId: number; text: string; photo?: string };
type Options = { store: Store; admin: number; from: string; replyTo: string; lookups?: Lookups; deliver?: (email: Email) => Promise<void>; now?: () => number };

export const EMAILS_PER_DAY = 20;
// Our own sites look like scams on purpose, or belong to the bot.
const OURS = new Set(["scamcheck-demo-ykwd.sprites.app", "scamcheck-demo-2-ykwd.sprites.app", "scamcheck-core-ykwd.sprites.app"]);

export async function resend({ from, replyTo, to, subject, text }: Email): Promise<void> {
  const body = JSON.stringify({ from, to: [to], reply_to: replyTo, subject, text });
  const res = await fetch(`${await connector("resend")}/emails`, {
    method: "POST",
    // Sending again after a lost answer does not send a second email.
    headers: { "content-type": "application/json", "idempotency-key": createHash("sha256").update(body).digest("hex") },
    body,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`the email service returned ${res.status}`);
}

// The website to report, or null if it must never be reported by email.
export function reportable(record: Case): string | null {
  const domain = listableDomain(record);
  return domain && !OURS.has(new URL(record.input.links[0]!).hostname) ? domain : null;
}

export function mailer({ store, admin, from, replyTo, lookups = liveLookups, deliver = resend, now = Date.now }: Options) {
  const sending = new Set<string>();

  async function recipients(record: Case): Promise<Abuse[]> {
    const hostname = new URL(record.input.links[0]!).hostname;
    const { host, registrar } = await contactsFor(record, lookups);
    // On a shared host such as netlify.app, the domain company could only take down the whole host.
    const own = getDomain(hostname) === getDomain(hostname, { allowPrivateDomains: true });
    const found = [host, own ? registrar : null].filter((c) => c !== null);
    return found.filter((c, i) => found.findIndex((o) => o.email.toLowerCase() === c.email.toLowerCase()) === i);
  }

  async function request(record: Case, chatId: number): Promise<Message[]> {
    const tell = (text: string) => [{ chatId, text }];
    const domain = reportable(record);
    if (!domain) return tell("I do not email reports about that website. It is an official or shared website, or one of my own demos. /report gives you a draft you can send yourself.");
    const state = store.reportState(domain);
    if (state === "waiting") return tell("A report about that website is already waiting for a person to check it.");
    if (state === "skipped") return tell("A person looked at that website and decided not to email a report. /report gives you a draft you can send yourself.");
    const all = await recipients(record);
    const to = all.filter((c) => !store.wasMailed(domain, c.email));
    if (!to.length) return tell(all.length ? "I have already reported that website to the companies I could find." : "I could not find who to email about that website. Please try again later, or send /report for other ways to report it.");
    const letter = letterFor(record);
    // False if the case was deleted, or someone else asked, while the companies were looked up.
    if (!store.saveReport(record.id, domain, { to, letter })) return tell("I could not save that request. Please try again.");
    const photo = store.caseImage(record.id);
    return [
      ...tell("Thank you. A person will check the report before it is emailed. I will tell you when it is sent. Nothing about you is included."),
      {
        chatId: admin,
        text: `📨 Report to check (${record.id})\n\nIt would be emailed to:\n${to.map((c) => `• ${c.name}: ${c.email}`).join("\n")}\n\nIf you agree that this is a scam:\n/send ${record.id}\n\nTo see it in your own inbox first:\n/testsend ${record.id}\n\nTo turn it down:\n/skip ${record.id}\n\nThe exact email follows.`,
        ...(photo && { photo }),
      },
      { chatId: admin, text: `Subject: ${letter.subject}\n\n${letter.text}` },
    ];
  }

  async function send(id: string): Promise<Message[]> {
    const tell = (text: string) => ({ chatId: admin, text });
    const report = store.report(id);
    if (!report) return [tell("No report with that ID is waiting. It may have been sent, or the person deleted the case.")];
    const { domain, to, letter } = report;
    if (sending.has(domain)) return [tell("That report is being sent now.")];
    sending.add(domain);
    try {
      const sent: string[] = [];
      const failed: string[] = [];
      for (const { email } of to.filter((c) => !store.wasMailed(domain, c.email))) {
        if (store.mailedSince(now() - 86_400_000) >= EMAILS_PER_DAY) {
          failed.push(`${email}: today's limit of ${EMAILS_PER_DAY} emails is reached`);
          continue;
        }
        try {
          await deliver({ from, replyTo, to: email, ...letter });
          store.markMailed(domain, email, now());
          sent.push(email);
        } catch (error) {
          failed.push(`${email}: ${error instanceof Error ? error.message : "unknown error"}`);
        }
      }
      if (!failed.length) store.dropReport(domain);
      const person = sent.length ? store.chatOf(id) : null;
      return [
        tell([
          sent.length && `✅ Handed to the email service for:\n${sent.map((e) => `• ${e}`).join("\n")}\n\nReplies go to ${replyTo}.`,
          failed.length && `⚠️ Not sent:\n${failed.map((f) => `• ${f}`).join("\n")}\n\nTo try those again: /send ${id}`,
        ].filter(Boolean).join("\n\n") || "Everyone in that report has already been emailed."),
        ...(person ? [{ chatId: person, text: `📨 The website you flagged (${id}) has been reported to ${sent.length === 1 ? "a company" : `${sent.length} companies`} that may be able to take it down. They decide what happens next. I will tell you if it stops opening.` }] : []),
      ];
    } finally {
      sending.delete(domain);
    }
  }

  // The same email, sent to our own inbox only. Works for the demo sites, and is not counted as a report.
  async function trial(record: Case | undefined): Promise<Message[]> {
    const tell = (text: string) => [{ chatId: admin, text }];
    if (!record) return tell("I have no high risk website to test with. Send me https://scamcheck-demo-ykwd.sprites.app, wait for the result, then send /testsend.");
    const waiting = store.report(record.id);
    const letter: Letter = waiting?.letter ?? letterFor(record);
    const to = waiting?.to ?? (await recipients(record));
    try {
      await deliver({ from, replyTo, to: replyTo, subject: `[TEST] ${letter.subject}`, text: letter.text });
    } catch (error) {
      return tell(`The test email was not sent: ${error instanceof Error ? error.message : "unknown error"}.`);
    }
    const real = reportable(record)
      ? `A real report would go to:\n${to.map((c) => `• ${c.name}: ${c.email}`).join("\n") || "• nobody, as I found no contact"}`
      : "This website can only be tested. I never send a real report about it.";
    return tell(`✅ Test email for ${record.id} handed to the email service, for ${replyTo} only. No company was contacted.\n\n${real}`);
  }

  return async (ask: Ask, chatId: number): Promise<Message[]> => {
    if (ask.do === "request") return ask.record ? request(ask.record, chatId) : [];
    // handle() only lets the reviewer ask for these. Checked again, as this is what sends email.
    if (chatId !== admin) return [];
    if (ask.do === "send") return send(ask.id);
    if (ask.do === "test") return trial(ask.record);
    const skipped = store.skipReport(ask.id);
    return [{ chatId: admin, text: skipped ? `Turned down. I will not ask about that website again. If you change your mind: /send ${ask.id}` : "No report with that ID is waiting." }];
  };
}
