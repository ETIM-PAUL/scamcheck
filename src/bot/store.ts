import { DatabaseSync } from "node:sqlite";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Site } from "../campaign/group.js";
import type { Entry } from "../naughty/entry.js";
import { dirname, join } from "node:path";
import { Case } from "../schema.js";
import type { Snapshot } from "../recheck/snapshot.js";
import type { Place } from "../scam/playbook.js";
import type { Abuse, Letter } from "../takedown/report.js";

// Screenshots are kept beside the database, one folder per case.
export function openStore(path: string, files = join(dirname(path), "screenshots")) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS cases (id TEXT PRIMARY KEY, user TEXT NOT NULL, chat_id INTEGER NOT NULL, file_id TEXT, record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS hits (user TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS updates (id INTEGER PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS naughty (id TEXT PRIMARY KEY, domain TEXT NOT NULL UNIQUE, status TEXT NOT NULL, entry TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS invites (user TEXT PRIMARY KEY, chat_id INTEGER NOT NULL, code TEXT NOT NULL, expires INTEGER NOT NULL, joiner TEXT, joiner_chat INTEGER);
    CREATE TABLE IF NOT EXISTS pairs (user TEXT PRIMARY KEY, chat_id INTEGER NOT NULL, partner TEXT NOT NULL, partner_chat INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS languages (user TEXT PRIMARY KEY, language TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS spent (at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS down (case_id TEXT PRIMARY KEY, times INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS watch (case_id TEXT PRIMARY KEY, seen TEXT NOT NULL, changed_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS indexed (case_id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS unindex (case_id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS sites (id TEXT PRIMARY KEY, site TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS places (case_id TEXT PRIMARY KEY, playbook TEXT NOT NULL, step INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS reports (domain TEXT PRIMARY KEY, case_id TEXT NOT NULL, status TEXT NOT NULL, report TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS mailed (domain TEXT NOT NULL, email TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (domain, email));
  `);
  const siteFolder = (id: string) => join(files, "sites", id.replace(/[^\w-]/g, ""));
  // Each pairing is two rows, one from each side.
  const partnerOf = (user: string) => {
    const row = db.prepare("SELECT partner, partner_chat FROM pairs WHERE user = ?").get(user);
    return row ? { user: String(row.partner), chatId: Number(row.partner_chat) } : null;
  };
  // Removes the pairing and anything this person has waiting. Returns who was on the other side.
  const unpair = (user: string) => {
    const partner = partnerOf(user);
    db.prepare("DELETE FROM pairs WHERE user = ? OR partner = ?").run(user, user);
    db.prepare("DELETE FROM invites WHERE user = ? OR joiner = ?").run(user, user);
    return partner;
  };

  return {
    partnerOf,
    unpair,
    // Which language this person's voice notes are in.
    languageOf: (user: string) => String(db.prepare("SELECT language FROM languages WHERE user = ?").get(user)?.language ?? "en"),
    setLanguage(user: string, language: string) {
      db.prepare("INSERT OR REPLACE INTO languages (user, language) VALUES (?, ?)").run(user, language);
    },
    invite(codeHash: string, owner: { user: string; chatId: number }, expires: number) {
      db.prepare("INSERT OR REPLACE INTO invites (user, chat_id, code, expires) VALUES (?, ?, ?, ?)").run(owner.user, owner.chatId, codeHash, expires);
    },
    // The first person to use a live code holds it. Returns the chat to ask for confirmation.
    requestJoin(codeHash: string, joiner: { user: string; chatId: number }, now: number): number | null {
      const taken = db.prepare("UPDATE invites SET joiner = ?, joiner_chat = ? WHERE code = ? AND expires > ? AND joiner IS NULL AND user != ?")
        .run(joiner.user, joiner.chatId, codeHash, now, joiner.user);
      if (taken.changes !== 1) return null;
      return Number(db.prepare("SELECT chat_id FROM invites WHERE code = ?").get(codeHash)!.chat_id);
    },
    // Returns the joiner's chat, pairing the two if the owner accepted.
    answerJoin(owner: string, accept: boolean, now: number): number | null {
      const row = db.prepare("SELECT chat_id, joiner, joiner_chat FROM invites WHERE user = ? AND joiner IS NOT NULL AND expires > ?").get(owner, now);
      if (!row) return null;
      const joiner = String(row.joiner);
      db.prepare("DELETE FROM invites WHERE user = ?").run(owner);
      // They may have paired with someone else while waiting.
      if (accept && partnerOf(joiner)) return null;
      if (accept) {
        const add = db.prepare("INSERT INTO pairs (user, chat_id, partner, partner_chat) VALUES (?, ?, ?, ?)");
        add.run(owner, Number(row.chat_id), joiner, Number(row.joiner_chat));
        add.run(joiner, Number(row.joiner_chat), owner, Number(row.chat_id));
      }
      return Number(row.joiner_chat);
    },
    // False if Telegram has delivered this update before.
    firstDelivery: (updateId: number) =>
      db.prepare("INSERT OR IGNORE INTO updates (id) VALUES (?)").run(updateId).changes === 1,
    // Counts this message and returns how many the user sent in the last minute and day.
    hit(user: string, now: number) {
      db.prepare("DELETE FROM hits WHERE at <= ?").run(now - 86_400_000);
      db.prepare("INSERT INTO hits (user, at) VALUES (?, ?)").run(user, now);
      const count = db.prepare("SELECT count(*) AS n FROM hits WHERE user = ? AND at > ?");
      return { minute: Number(count.get(user, now - 60_000)!.n), day: Number(count.get(user, now - 86_400_000)!.n) };
    },
    // Counts one paid check and returns how many were made in the last day, by everyone.
    spend(now: number) {
      db.prepare("DELETE FROM spent WHERE at <= ?").run(now - 86_400_000);
      db.prepare("INSERT INTO spent (at) VALUES (?)").run(now);
      return Number(db.prepare("SELECT count(*) AS n FROM spent").get()!.n);
    },
    save(user: string, chatId: number, fileId: string | null, record: Case) {
      db.prepare("INSERT INTO cases (id, user, chat_id, file_id, record) VALUES (?, ?, ?, ?, ?)")
        .run(record.id, user, chatId, fileId, JSON.stringify(Case.parse(record)));
    },
    // False if the user deleted the case while it was being checked.
    update: (record: Case) =>
      db.prepare("UPDATE cases SET record = ? WHERE id = ?").run(JSON.stringify(Case.parse(record)), record.id).changes === 1,
    // Has a phone number, account or wallet shown up in an earlier high risk case?
    pastHighRisk: (value: string, exceptId: string) =>
      db.prepare("SELECT record FROM cases WHERE id != ? AND instr(record, ?) > 0").all(exceptId, value).some((row) => {
        const c = Case.parse(JSON.parse(String(row.record)));
        // Websites and page designs are weaker: they are reported by the family tree but add no score.
        return c.verdict?.risk === "high" && c.identifiers.some((i) => !["domain", "page_design"].includes(i.kind) && i.value === value);
      }),
    // Which step of a known scam a case reads like. Skipped if the case has been deleted.
    savePlace(caseId: string, { playbook, step }: Place) {
      db.prepare("INSERT OR REPLACE INTO places (case_id, playbook, step) SELECT id, ?, ? FROM cases WHERE id = ?").run(playbook, step, caseId);
    },
    // The same person's other cases since then. Nobody else's are ever used.
    placesBefore: (caseId: string, since: number): (Place & { risky: boolean })[] =>
      db.prepare(`
        SELECT p.playbook, p.step, json_extract(c.record, '$.verdict.risk') AS risk FROM places p JOIN cases c ON c.id = p.case_id
        WHERE c.id != ? AND c.user = (SELECT user FROM cases WHERE id = ?) AND json_extract(c.record, '$.createdAt') >= ?`)
        .all(caseId, caseId, new Date(since).toISOString())
        .map((row) => ({ playbook: String(row.playbook), step: Number(row.step), risky: row.risk === "high" || row.risk === "suspicious" })),
    // Reports the reviewer has still to approve, or has turned down. One for each website.
    reportState: (domain: string) => db.prepare("SELECT status FROM reports WHERE domain = ?").get(domain)?.status as "waiting" | "skipped" | undefined,
    saveReport: (caseId: string, domain: string, report: { to: Abuse[]; letter: Letter }) =>
      db.prepare("INSERT OR IGNORE INTO reports (domain, case_id, status, report) SELECT ?, id, 'waiting', ? FROM cases WHERE id = ?")
        .run(domain, JSON.stringify(report), caseId).changes === 1,
    report(caseId: string) {
      const row = db.prepare("SELECT domain, report FROM reports WHERE case_id = ? AND case_id != ''").get(caseId);
      return row ? { domain: String(row.domain), ...(JSON.parse(String(row.report)) as { to: Abuse[]; letter: Letter }) } : null;
    },
    skipReport: (caseId: string) => db.prepare("UPDATE reports SET status = 'skipped' WHERE case_id = ? AND case_id != ''").run(caseId).changes === 1,
    dropReport(domain: string) {
      db.prepare("DELETE FROM reports WHERE domain = ?").run(domain);
    },
    // Which company was emailed about which website. It holds nothing about who asked, so it outlives /forget.
    wasMailed: (domain: string, email: string) => db.prepare("SELECT 1 FROM mailed WHERE domain = ? AND email = ?").get(domain, email.toLowerCase()) !== undefined,
    markMailed(domain: string, email: string, at: number) {
      db.prepare("INSERT OR REPLACE INTO mailed (domain, email, at) VALUES (?, ?, ?)").run(domain, email.toLowerCase(), at);
    },
    mailedSince: (since: number) => Number(db.prepare("SELECT count(*) AS n FROM mailed WHERE at > ?").get(since)!.n),
    chatOf(caseId: string): number | null {
      const row = db.prepare("SELECT chat_id FROM cases WHERE id = ?").get(caseId);
      return row ? Number(row.chat_id) : null;
    },
    hasCase: (id: string) => db.prepare("SELECT 1 FROM cases WHERE id = ?").get(id) !== undefined,
    // Which cases the search index holds. False if the case has been deleted.
    markIndexed: (id: string) =>
      db.prepare("INSERT OR REPLACE INTO indexed (case_id) SELECT id FROM cases WHERE id = ?").run(id).changes === 1,
    queueUnindex(id: string) {
      db.prepare("INSERT OR IGNORE INTO unindex (case_id) VALUES (?)").run(id);
    },
    toUnindex: (): string[] => db.prepare("SELECT case_id FROM unindex LIMIT 1000").all().map((row) => String(row.case_id)),
    unindexed(ids: string[]) {
      for (const id of ids) db.prepare("DELETE FROM unindex WHERE case_id = ?").run(id);
    },
    saveImages(caseId: string, images: string[]) {
      if (!images.length) return;
      mkdirSync(join(files, caseId), { recursive: true });
      images.forEach((image, i) => writeFileSync(join(files, caseId, `${i + 1}.png`), Buffer.from(image, "base64")));
    },
    // How many checks in a row this case's link has failed to open.
    markDown(caseId: string): number {
      db.prepare("INSERT INTO down (case_id, times) VALUES (?, 1) ON CONFLICT (case_id) DO UPDATE SET times = times + 1").run(caseId);
      return Number(db.prepare("SELECT times FROM down WHERE case_id = ?").get(caseId)!.times);
    },
    markUp(caseId: string) {
      db.prepare("DELETE FROM down WHERE case_id = ?").run(caseId);
    },
    saveWatch(caseId: string, seen: Snapshot[], changedAt: number) {
      db.prepare("INSERT OR REPLACE INTO watch (case_id, seen, changed_at) VALUES (?, ?, ?)").run(caseId, JSON.stringify(seen), changedAt);
    },
    // Open cases with a link and a risky verdict, those waiting longest for a change last.
    watched(limit: number) {
      return db.prepare(`
        SELECT c.chat_id, c.record, w.seen, w.changed_at FROM cases c LEFT JOIN watch w ON w.case_id = c.id
        WHERE json_extract(c.record, '$.status') = 'decided'
          AND json_extract(c.record, '$.verdict.risk') IN ('high', 'suspicious')
          AND json_array_length(c.record, '$.input.links') > 0
        ORDER BY coalesce(w.changed_at, 9e15) DESC LIMIT ?`).all(limit).map((row) => {
        const record = Case.parse(JSON.parse(String(row.record)));
        return {
          chatId: Number(row.chat_id),
          record,
          seen: (row.seen ? JSON.parse(String(row.seen)) : []) as Snapshot[],
          changedAt: row.changed_at ? Number(row.changed_at) : Date.parse(record.createdAt),
        };
      });
    },
    // Closed cases still owed an alert.
    unsentClosed: () =>
      db.prepare(`SELECT chat_id, record FROM cases WHERE json_extract(record, '$.status') = 'closed'
        AND EXISTS (SELECT 1 FROM json_each(record, '$.alerts') WHERE json_extract(value, '$.sentAt') IS NULL) LIMIT 100`)
        .all().map((row) => ({ chatId: Number(row.chat_id), record: Case.parse(JSON.parse(String(row.record))) })),
    riskyCases: (): Case[] =>
      db.prepare("SELECT record FROM cases WHERE json_extract(record, '$.verdict.risk') IN ('high', 'suspicious')")
        .all().map((row) => Case.parse(JSON.parse(String(row.record)))),
    // Listed, rejected or removed: either way the reviewer has decided.
    hasEntry: (domain: string) => db.prepare("SELECT 1 FROM naughty WHERE domain = ?").get(domain) !== undefined,
    // A listed entry is a copy holding nothing about the person who reported it, so it outlives /forget.
    addEntry(entry: Entry, status: "listed" | "rejected", caseId: string) {
      const picture = join(files, caseId, "1.png");
      if (status === "listed" && existsSync(picture)) {
        mkdirSync(join(files, "naughty"), { recursive: true });
        copyFileSync(picture, join(files, "naughty", `${entry.id}.png`));
        entry = { ...entry, image: true };
      }
      db.prepare("INSERT INTO naughty (id, domain, status, entry) VALUES (?, ?, ?, ?)").run(entry.id, entry.domain, status, JSON.stringify(entry));
    },
    listed: (): Entry[] =>
      db.prepare("SELECT entry FROM naughty WHERE status = 'listed' ORDER BY json_extract(entry, '$.approvedAt') DESC")
        .all().map((row) => JSON.parse(String(row.entry)) as Entry),
    removeEntry(id: string) {
      rmSync(join(files, "naughty", `${id.replace(/[^\w-]/g, "")}.png`), { force: true });
      if (db.prepare("DELETE FROM sites WHERE id = ?").run(id).changes) {
        rmSync(siteFolder(id), { recursive: true, force: true });
        db.prepare("INSERT OR IGNORE INTO unindex (case_id) VALUES (?)").run(id);
      }
      return db.prepare("UPDATE naughty SET status = 'rejected' WHERE id = ? AND status = 'listed'").run(id).changes === 1;
    },
    // Evidence from our own visit to a listed website. It holds nothing about who reported it.
    saveSite(site: Site, images: string[], replay: string | null): boolean {
      if (!db.prepare("SELECT 1 FROM naughty WHERE id = ? AND status = 'listed'").get(site.id)) return false;
      const folder = siteFolder(site.id);
      rmSync(folder, { recursive: true, force: true });
      mkdirSync(folder, { recursive: true });
      images.forEach((image, i) => writeFileSync(join(folder, `${i + 1}.png`), Buffer.from(image, "base64")));
      if (replay) writeFileSync(join(folder, "replay.mp4"), Buffer.from(replay, "base64"));
      db.prepare("INSERT OR REPLACE INTO sites (id, site) VALUES (?, ?)").run(site.id, JSON.stringify(site));
      return true;
    },
    // Oldest approval first.
    sites: (): Site[] =>
      db.prepare("SELECT s.site FROM sites s JOIN naughty n ON n.id = s.id WHERE n.status = 'listed' ORDER BY json_extract(n.entry, '$.approvedAt'), n.id")
        .all().map((row) => JSON.parse(String(row.site)) as Site),
    siteFiles(id: string): { name: string; data: Buffer }[] {
      const folder = siteFolder(id);
      return existsSync(folder) ? readdirSync(folder).sort().map((name) => ({ name, data: readFileSync(join(folder, name)) })) : [];
    },
    // Only pictures of entries that are on the list right now.
    entryImage(id: string): Buffer | null {
      const row = db.prepare("SELECT 1 FROM naughty WHERE id = ? AND status = 'listed'").get(id);
      const file = join(files, "naughty", `${id}.png`);
      return row && existsSync(file) ? readFileSync(file) : null;
    },
    caseImage(caseId: string): string | null {
      const file = join(files, caseId.replace(/[^\w-]/g, ""), "1.png");
      return existsSync(file) ? readFileSync(file).toString("base64") : null;
    },
    casesFor: (user: string): Case[] =>
      db.prepare("SELECT record FROM cases WHERE user = ?").all(user).map((row) => Case.parse(JSON.parse(String(row.record)))),
    forget(user: string) {
      for (const row of db.prepare("SELECT id FROM cases WHERE user = ?").all(user)) {
        rmSync(join(files, String(row.id)), { recursive: true, force: true });
        db.prepare("DELETE FROM watch WHERE case_id = ?").run(String(row.id));
        db.prepare("DELETE FROM down WHERE case_id = ?").run(String(row.id));
        db.prepare("INSERT OR IGNORE INTO unindex (case_id) SELECT case_id FROM indexed WHERE case_id = ?").run(String(row.id));
        db.prepare("DELETE FROM indexed WHERE case_id = ?").run(String(row.id));
        db.prepare("DELETE FROM reports WHERE case_id = ? AND status = 'waiting'").run(String(row.id));
        // A website the reviewer turned down stays turned down, without the case.
        db.prepare("UPDATE reports SET case_id = '', report = '{}' WHERE case_id = ?").run(String(row.id));
        db.prepare("DELETE FROM places WHERE case_id = ?").run(String(row.id));
      }
      db.prepare("DELETE FROM languages WHERE user = ?").run(user);
      return Number(db.prepare("DELETE FROM cases WHERE user = ?").run(user).changes);
    },
    close: () => db.close(),
  };
}

export type Store = ReturnType<typeof openStore>;
