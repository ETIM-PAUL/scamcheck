// Turns one Telegram update into at most one reply, opening a case when there is something to check.
import { randomUUID } from "node:crypto";
import { parse } from "tldts";
import type { Case, Identifier } from "../schema.js";
import { isSecret } from "../wallet/explain.js";
import { dispute, review, type Answer } from "../naughty/review.js";
import { draftReport, methodIn, saysTheyPaid, urgentSteps, type Method } from "./paid.js";
import { cleanLink, hash, redact } from "./redact.js";
import { family } from "./shield.js";
import type { Store } from "./store.js";
import { LANGUAGES, MAX_BYTES, MAX_SECONDS, type Language, type Transcript } from "./voice.js";

type Entity = { type: string; offset: number; length: number; url?: string };
type File = { file_id: string; mime_type?: string; duration?: number; file_size?: number };
export type Update = {
  update_id: number;
  message?: {
    chat: { id: number; type: string };
    forward_origin?: unknown;
    from?: { first_name?: string };
    text?: string;
    caption?: string;
    entities?: Entity[];
    caption_entities?: Entity[];
    photo?: { file_id: string }[];
    document?: File;
    voice?: File;
    audio?: File;
  };
};
export type Listen = { fileId: string; mimeType: string; language: Language; caption: string; forwarded: boolean };
// `check` is set when there is a case to look into after replying, `listen` when there is audio to hear first.
export type Reply = { chatId: number; text: string; check?: Case; followUp?: string; photo?: string; notify?: { chatId: number; text: string }; listen?: Listen; report?: Case };

export const PER_MINUTE = 5;
export const PER_DAY = 30;
// Across everyone, so many accounts together cannot run up an unlimited bill.
export const ALL_PER_DAY = 500;
const BUSY = "I have reached my limit of checks for today. Until I can check it, do not pay, sign in or share any code. If you already paid, send /paid.";
// Below this the words are more guess than transcript.
const MIN_CONFIDENCE = 0.4;

export const PRIVACY = `Privacy
- I save what you send so I can check it and warn you if it changes.
- I remove phone numbers, account and card numbers, emails and codes before saving. Names may remain.
- Voice notes are sent to a speech-to-text service. I do not keep the audio, only the words.
- Links and text may be sent to web search and AI services to be checked.
- Send /forget to delete your cases.
- Send /paid if you have already paid or shared details.
- With Family Shield (/family), a relative you accept is told your risk level, never your message.
- A website you send may be listed publicly as suspected, after a person approves it. Nothing about you is listed.
Never send me a PIN, password, one-time code or recovery phrase.`;

const SECRET_WARNING = "That looks like a private key or recovery phrase, so I have not saved it. Delete your message and never share it. If you gave it to a website, move your funds to a new wallet now.";

const WELCOME = `Forward me a suspicious message, link, screenshot or voice note and I will open a case.\nFor voice notes in Hausa or Yoruba, send /language.\nTo help take a scam website down, send /report.\n\n${PRIVACY}`;

export function handle(update: Update, store: Store, key: string, now = Date.now(), admin?: number, bot = ""): Reply | null {
  const message = update.message;
  // Private chats only: a case must belong to one person.
  if (!message || message.chat.type !== "private" || !store.firstDelivery(update.update_id)) return null;
  const chatId = message.chat.id;
  const user = hash(String(chatId), key);
  const reply = (text: string): Reply => ({ chatId, text });
  const raw = message.text ?? message.caption ?? "";
  const command = raw.trim().split(/[\s@]/)[0];

  // Deleting your data is never rate limited.
  const me = { user, chatId, name: message.from?.first_name ?? "" };
  if (command === "/leave") {
    const answer = family(command, "", me, store, key, bot, now);
    return { ...reply(answer.text), ...(answer.notify && { notify: answer.notify }) };
  }
  if (command === "/forget") {
    const partner = store.unpair(user);
    const ended = partner && { notify: { chatId: partner.chatId, text: "Your Family Shield partner has ended the pairing. No more alerts will be sent either way." } };
    const n = store.forget(user);
    return { ...reply(n ? `Deleted ${n} case${n === 1 ? "" : "s"}.` : "I have no cases saved for you."), ...ended };
  }

  // The reviewer is recognised by their chat, which only Telegram can vouch for.
  const [, arg = "", ...rest] = raw.trim().split(/\s+/);
  if (chatId === admin && /^\/(review|approve|reject|remove)$/.test(command ?? "")) {
    const answer: Answer = review(command!, arg, store, now);
    const photo = answer.photo && store.caseImage(answer.photo.caseId);
    return { ...reply(answer.text), ...(photo && { photo }) };
  }

  // Urgent help comes before the rate limit, and before anything that could be slow.
  const chosen = /^\/(bank|card|crypto|password)$/.exec(command ?? "")?.[1] as Method | undefined;
  if (chosen || command === "/paid" || (!message.forward_origin && saysTheyPaid(raw))) {
    const method = chosen ?? methodIn(raw);
    return {
      ...reply(urgentSteps(method, raw)),
      ...(method && { followUp: draftReport(method, store.casesFor(user).at(-1)) }),
    };
  }

  const sent = store.hit(user, now);
  if (sent.minute > PER_MINUTE || sent.day > PER_DAY) {
    // Say so once, then stay quiet, so a flood does not get a flood back.
    if (sent.minute !== PER_MINUTE + 1 && sent.day !== PER_DAY + 1) return null;
    return reply(sent.day > PER_DAY ? "You have reached today's limit. Please try again tomorrow." : "Too many messages. Please wait a minute.");
  }

  // The dispute link on the list opens the bot with "/start dispute_<id>".
  const disputed = command === "/start" ? /^dispute_(n_\w+)$/.exec(arg)?.[1] : command === "/dispute" ? arg : undefined;
  if (disputed !== undefined) {
    const answer = dispute(disputed, command === "/dispute" ? rest.join(" ") : "", store, key);
    return { ...reply(answer.text), ...(answer.notify && admin && { notify: { chatId: admin, text: answer.notify } }) };
  }
  // The invitation link opens the bot with "/start join_<code>".
  const invited = command === "/start" ? /^join_(\w+)$/.exec(raw.trim().split(/\s+/)[1] ?? "")?.[1] : undefined;
  if (invited || /^\/(family|join|accept|decline)$/.test(command ?? "")) {
    const answer = family(invited ? "/join" : command!, invited ?? raw.trim().split(/\s+/)[1] ?? "", me, store, key, bot, now);
    return { ...reply(answer.text), ...(answer.notify && { notify: answer.notify }) };
  }
  if (command === "/start" || command === "/help") return reply(WELCOME);
  if (command === "/report") {
    const target = store.casesFor(user).filter((c) => c.verdict?.risk === "high" && c.input.links.length && (!arg || c.id === arg)).at(-1);
    if (!target) return reply("I have no high risk website of yours to report. Send me the link first.");
    return { ...reply("Finding who can take it down…"), report: target };
  }
  if (command === "/privacy") return reply(PRIVACY);
  if (command === "/language") {
    const wanted = Object.entries(LANGUAGES).find(([code, name]) => [code, name.toLowerCase()].includes(arg.toLowerCase()));
    if (wanted) store.setLanguage(user, wanted[0]);
    const current = LANGUAGES[store.languageOf(user) as Language];
    return reply(`${wanted ? "Done. " : ""}I listen to your voice notes as ${current}. To change it, send /language english, /language hausa or /language yoruba. My replies are in English.`);
  }
  if (isSecret(raw)) {
    return reply(SECRET_WARNING);
  }

  const entities = message.entities ?? message.caption_entities ?? [];
  // A voice note, or a recording forwarded from another app. A link beside it is checked as usual instead.
  const audio = message.voice ?? message.audio ?? (message.document?.mime_type?.startsWith("audio/") ? message.document : undefined);
  if (audio && !entities.some((e) => e.type === "url" || e.type === "text_link")) {
    if ((audio.duration ?? 0) > MAX_SECONDS || (audio.file_size ?? 0) > MAX_BYTES) {
      return reply(`That recording is too long for me. Send one of up to ${MAX_SECONDS / 60} minutes, or type the message.`);
    }
    if (store.spend(now) > ALL_PER_DAY) return reply(BUSY);
    return {
      ...reply("I am listening to your voice note."),
      listen: {
        fileId: audio.file_id,
        mimeType: audio.mime_type ?? "audio/ogg",
        language: store.languageOf(user) as Language,
        caption: raw.trim(),
        forwarded: Boolean(message.forward_origin),
      },
    };
  }

  const fileId =
    message.photo?.at(-1)?.file_id ??
    (message.document?.mime_type?.startsWith("image/") ? message.document.file_id : null);
  if (!raw.trim() && !fileId) return reply("Send me a message, link, screenshot or voice note to check.");
  if (store.spend(now) > ALL_PER_DAY) return reply(BUSY);
  const type = fileId ? "screenshot" : "text";
  return openCase({ chatId, user, raw, entities, fileId, type, language: "en" }, store, key, now);
}

// What to say once a voice note has been heard, or could not be.
export function heard(chatId: number, listen: Listen, transcript: Transcript | null, store: Store, key: string, now = Date.now()): Reply {
  const reply = (text: string): Reply => ({ chatId, text });
  if (!transcript) return reply("I could not listen to that voice note just now. Please type the message instead.");
  const said = transcript.text.trim();
  if (!said || transcript.confidence < MIN_CONFIDENCE) {
    return reply(`I could not make out the words. Please type the message, or send a clearer recording. I listened for ${LANGUAGES[listen.language]}; to change that, send /language.`);
  }
  if (isSecret(said)) return reply(SECRET_WARNING);
  const user = hash(String(chatId), key);
  if (!listen.forwarded && saysTheyPaid(said)) {
    const method = methodIn(said);
    return {
      ...reply(urgentSteps(method, said)),
      ...(method && { followUp: draftReport(method, store.casesFor(user).at(-1)) }),
    };
  }
  const raw = [listen.caption, said].filter(Boolean).join("\n");
  const opened = openCase({ chatId, user, raw, entities: spokenLinks(raw), fileId: null, type: "voice", language: listen.language }, store, key, now);
  // Personal details are removed before the words are repeated back.
  // Website names are written so that they cannot be tapped.
  const clean = redact(said, key).text;
  const shown = spokenLinks(clean).reduceRight((t, e) => t.slice(0, e.offset) + t.slice(e.offset, e.offset + e.length).replaceAll(".", "[.]") + t.slice(e.offset + e.length), clean);
  return { ...opened, text: `I heard: “${shown.length > 1500 ? `${shown.slice(0, 1500)}…` : shown}”\n\nIf that is wrong, type what was said and I will check that instead.\n\n${opened.text}` };
}

// Speech has no links to tap, so website names are picked out of the words, to be opened like any other.
function spokenLinks(text: string): Entity[] {
  return [...text.matchAll(/(?<![@\w.-])(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[\w./-]*[\w/])?/gi)]
    .filter((m) => parse(m[0]).isIcann)
    .map((m) => ({ type: "url", offset: m.index, length: m[0].length }));
}

type Received = {
  chatId: number;
  user: string;
  raw: string;
  entities: Entity[];
  fileId: string | null;
  type: "text" | "screenshot" | "voice";
  language: string;
};

// Saves what arrived as a case, with personal details removed.
function openCase({ chatId, user, raw, entities, fileId, type, language }: Received, store: Store, key: string, now: number): Reply {
  const reply = (text: string): Reply => ({ chatId, text });
  // Entities also carry links hidden behind other words.
  const found = entities.flatMap((e) =>
    e.type === "text_link" && e.url ? [e.url] : e.type === "url" ? [raw.slice(e.offset, e.offset + e.length)] : [],
  );
  const links = [...new Set(found.map(cleanLink).filter((l) => l !== null))];

  // Take links out before redacting, so digits inside a link do not count as phone numbers.
  let text = raw;
  const typed = entities.filter((e) => e.type === "url").sort((a, b) => b.offset - a.offset);
  for (const e of typed) text = text.slice(0, e.offset) + "[link]" + text.slice(e.offset + e.length);
  const clean = redact(text, key);
  // A WhatsApp link carries the number it messages.
  const numbers = links.flatMap((l) => /^https:\/\/(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=)\+?(\d{8,15})/.exec(l)?.[1] ?? []);
  const chats = numbers.flatMap((n) => redact(`+${n}`, key).identifiers);
  const domains: Identifier[] = [...new Set(links.map((l) => new URL(l).hostname))].map((value) => ({ kind: "domain", value }));

  const record: Case = {
    id: `case_${randomUUID().slice(0, 8)}`,
    status: "open",
    createdAt: new Date(now).toISOString(),
    input: {
      type: type === "text" && links.length && text.trim() === "[link]" ? "link" : type,
      text: clean.text.trim() || null,
      links,
      language,
    },
    identifiers: [...clean.identifiers, ...chats, ...domains],
    evidence: [],
    screenshots: [],
    verdict: null,
    alerts: [],
  };
  store.save(user, chatId, fileId, record);
  if (!record.input.text && !links.length) {
    return reply(`I have saved this as ${record.id}, but I cannot read screenshots yet. Send the message text or link from it.`);
  }
  return {
    ...reply(`I have saved this as ${record.id} and I am checking it. Until you hear back, do not pay, sign in or share any code.`),
    check: record,
  };
}
