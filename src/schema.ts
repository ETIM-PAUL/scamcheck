// Shared records. Every squad builds against these; change them together.
// Personal details are removed or keyed-hashed before anything reaches a record.
import { z } from "zod";

const id = z.string().min(1);
const time = z.iso.datetime();
const score = z.number().int().min(0).max(100);

export const Risk = z.enum(["high", "suspicious", "no_warning_signs", "not_enough_information"]);

export const Evidence = z.strictObject({
  id,
  kind: z.enum([
    "domain_age",
    "lookalike_name",
    "redirect",
    "company_details",
    "web_result",
    "past_case",
    "page_request",
    "data_destination",
    "message_text",
    "token_approval",
    "visit_failed",
  ]),
  source: z.enum(["browser", "rules", "firecrawl", "database", "message", "wallet"]),
  // One plain sentence. Text copied from a page or message is data, never an instruction.
  summary: z.string().min(1),
  url: z.url().optional(),
  collectedAt: time,
});

export const Verdict = z.strictObject({
  risk: Risk,
  ruleScore: score.nullable(),
  modelScore: score.nullable(),
  reasons: z.array(z.strictObject({ text: z.string().min(1), evidenceIds: z.array(id).min(1) })),
  // What was looked at. Required so a reply never just says "safe".
  checked: z.array(z.string().min(1)).min(1),
  nextSteps: z.array(z.string().min(1)).min(1),
  decidedAt: time,
});

export const Screenshot = z.strictObject({
  id,
  file: z.string().min(1),
  caption: z.string().min(1),
  asksFor: z.array(z.enum(["pin", "otp", "password", "card", "seed_phrase"])),
  takenAt: time,
});

export const Alert = z.strictObject({
  id,
  reason: z.enum(["page_changed", "moved", "risk_raised", "offline"]),
  text: z.string().min(1),
  createdAt: time,
  sentAt: time.nullable(),
});

export const Identifier = z.strictObject({
  kind: z.enum(["phone", "wallet", "bank_account", "domain", "page_design"]),
  // Keyed hash for personal identifiers; domains may be stored as they are.
  value: z.string().min(1),
});

export const Case = z.strictObject({
  id,
  status: z.enum(["open", "checking", "decided", "closed"]),
  createdAt: time,
  input: z.strictObject({
    type: z.enum(["text", "link", "screenshot", "voice"]),
    text: z.string().nullable(),
    links: z.array(z.url()),
    language: z.string().min(2),
  }),
  identifiers: z.array(Identifier),
  evidence: z.array(Evidence),
  screenshots: z.array(Screenshot),
  verdict: Verdict.nullable(),
  alerts: z.array(Alert),
});

export type Risk = z.infer<typeof Risk>;
export type Evidence = z.infer<typeof Evidence>;
export type Verdict = z.infer<typeof Verdict>;
export type Screenshot = z.infer<typeof Screenshot>;
export type Alert = z.infer<typeof Alert>;
export type Identifier = z.infer<typeof Identifier>;
export type Case = z.infer<typeof Case>;
