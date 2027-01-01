// The reviewer's commands and public disputes, all over Telegram.
import { randomUUID } from "node:crypto";
import { redact } from "../bot/redact.js";
import type { Store } from "../bot/store.js";
import { defang, listableDomain, publicSigns } from "./entry.js";

export type Answer = { text: string; photo?: { caseId: string }; notify?: string; listed?: string };

function next(store: Store): Answer {
  const waiting = store.riskyCases().find((c) => {
    const domain = listableDomain(c);
    return domain && !store.hasEntry(domain);
  });
  if (!waiting) return { text: "Nothing is waiting for review." };
  return {
    text: [
      `Review ${waiting.id}`,
      `Website: ${defang(listableDomain(waiting)!)}`,
      `Would be published with:\n${publicSigns(waiting).map((s) => `• ${s}`).join("\n")}`,
      "Check the picture too: it is published with the entry.",
      `/approve ${waiting.id}\n/reject ${waiting.id}`,
    ].join("\n\n"),
    photo: { caseId: waiting.id },
  };
}

export function review(command: string, arg: string, store: Store, now: number): Answer {
  if (command === "/review") return next(store);
  if (command === "/remove") {
    return { text: store.removeEntry(arg) ? "Removed from the Naughty List. If you saved its evidence in Box, delete it there too." : "No listed entry with that ID." };
  }
  const record = store.riskyCases().find((c) => c.id === arg);
  const domain = record && listableDomain(record);
  if (!record || !domain || store.hasEntry(domain)) return { text: "That case is not waiting for review. Send /review." };
  const approved = command === "/approve";
  const id = `n_${randomUUID().slice(0, 8)}`;
  store.addEntry(
    { id, domain, signs: publicSigns(record), firstSeen: record.createdAt, approvedAt: new Date(now).toISOString(), image: false },
    approved ? "listed" : "rejected",
    record.id,
  );
  return { ...(approved && { listed: domain }), text: approved ? `Listed ${defang(domain)} as suspected (entry ${id}).` : `Rejected. ${defang(domain)} will not be asked about again.` };
}

export function dispute(entryId: string, reason: string, store: Store, key: string): Answer {
  const entry = store.listed().find((e) => e.id === entryId);
  if (!entry) return { text: "I could not find that entry." };
  if (!reason) return { text: `To dispute the listing of ${defang(entry.domain)}, send:\n/dispute ${entryId} followed by why it is wrong.` };
  return {
    text: "Thank you. A person will review your dispute.",
    notify: `Dispute for ${defang(entry.domain)}:\n${redact(reason, key).text.slice(0, 500)}\n\nTo take it off the list: /remove ${entryId}`,
  };
}
