import { DatabaseSync } from "node:sqlite";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Case } from "../schema.js";

// Screenshots are kept beside the database, one folder per case.
export function openStore(path: string, files = join(dirname(path), "screenshots")) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS cases (id TEXT PRIMARY KEY, user TEXT NOT NULL, chat_id INTEGER NOT NULL, file_id TEXT, record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS hits (user TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS updates (id INTEGER PRIMARY KEY);
  `);
  return {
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
        return c.verdict?.risk === "high" && c.identifiers.some((i) => i.kind !== "domain" && i.value === value);
      }),
    saveImages(caseId: string, images: string[]) {
      if (!images.length) return;
      mkdirSync(join(files, caseId), { recursive: true });
      images.forEach((image, i) => writeFileSync(join(files, caseId, `${i + 1}.png`), Buffer.from(image, "base64")));
    },
    casesFor: (user: string): Case[] =>
      db.prepare("SELECT record FROM cases WHERE user = ?").all(user).map((row) => Case.parse(JSON.parse(String(row.record)))),
    forget(user: string) {
      for (const row of db.prepare("SELECT id FROM cases WHERE user = ?").all(user)) {
        rmSync(join(files, String(row.id)), { recursive: true, force: true });
      }
      return Number(db.prepare("DELETE FROM cases WHERE user = ?").run(user).changes);
    },
    close: () => db.close(),
  };
}

export type Store = ReturnType<typeof openStore>;
