// Puts a campaign's evidence in Box. The connector can add files but not share or delete them,
// so a person shares the folder, and nothing about any user may be sent here.
import { createHash } from "node:crypto";
import { connector } from "../gateway.js";
import type { Store } from "../bot/store.js";
import { summary, type Campaign, type Report } from "./group.js";

export type Drive = {
  folder(name: string, parent: string): Promise<string>;
  // Adds a file, or a new version when one with that name has changed.
  put(name: string, data: Buffer, folder: string): Promise<void>;
};

const MAX_BYTES = 45 * 1024 * 1024; // the connector stops at 50 MiB

type Conflict = { id: string; sha1?: string };
type BoxAnswer = { id?: string; context_info?: { conflicts?: Conflict | Conflict[] } };
// Box says which item already has the name: a list for folders, one item for files.
const conflict = (answer: BoxAnswer) => [answer.context_info?.conflicts ?? []].flat()[0];

export const box: Drive = {
  async folder(name, parent) {
    const res = await fetch(`${await connector("box")}/2.0/folders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, parent: { id: parent } }),
      signal: AbortSignal.timeout(20_000),
    });
    const answer = (await res.json().catch(() => ({}))) as BoxAnswer;
    const id = res.ok ? answer.id : res.status === 409 ? conflict(answer)?.id : undefined;
    if (!id) throw new Error(`box returned ${res.status} for a folder`);
    return id;
  },
  async put(name, data, folder) {
    const base = `${await connector("box")}/upload/files`;
    const send = (path: string, attributes: object) => {
      const form = new FormData();
      // Box needs the attributes before the file.
      form.append("attributes", JSON.stringify(attributes));
      form.append("file", new Blob([new Uint8Array(data)]), name);
      return fetch(`${base}${path}`, { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
    };
    let res = await send("/content", { name, parent: { id: folder } });
    if (res.status === 409) {
      const old = conflict((await res.json().catch(() => ({}))) as BoxAnswer);
      if (!old) throw new Error("box named no conflicting file");
      if (old.sha1 === createHash("sha1").update(data).digest("hex")) return;
      res = await send(`/${old.id}/content`, { name });
    }
    if (!res.ok) throw new Error(`box returned ${res.status} for a file`);
  },
};

// Safe to run again: folders are reused and unchanged files are skipped. Returns the folder's id.
export async function pack(campaign: Campaign, reports: Report[], store: Store, drive: Drive): Promise<{ folder: string; files: number }> {
  const files: { folder: string[]; name: string; data: Buffer; collectedAt: string }[] = [];
  const now = new Date().toISOString();
  files.push({ folder: [], name: "summary.txt", data: Buffer.from(summary(campaign)), collectedAt: now });
  // Named by address, so packing again replaces the same report.
  for (const r of reports) files.push({ folder: ["reports"], name: `${r.email}.txt`, data: Buffer.from(`To: ${r.name} <${r.email}>\n${r.text}`), collectedAt: now });
  for (const site of campaign.sites) {
    for (const { name, data } of store.siteFiles(site.id)) {
      if (data.length <= MAX_BYTES) files.push({ folder: ["sites", site.domain], name, data, collectedAt: site.record.verdict!.decidedAt });
    }
  }
  const manifest = files.map(({ folder, name, data, collectedAt }) => ({
    file: [...folder, name].join("/"), sha256: createHash("sha256").update(data).digest("hex"), bytes: data.length, collectedAt,
  }));
  files.push({ folder: [], name: "manifest.json", data: Buffer.from(JSON.stringify({ campaign: campaign.id, files: manifest }, null, 2)), collectedAt: now });

  const top = await drive.folder(campaign.id, await drive.folder("ScamCheck campaigns", "0"));
  const made = new Map([["", top]]);
  for (const { folder, name, data } of files) {
    let parent = top;
    for (let i = 0; i < folder.length; i++) {
      const path = folder.slice(0, i + 1).join("/");
      parent = made.get(path) ?? (await drive.folder(folder[i]!, parent));
      made.set(path, parent);
    }
    await drive.put(name, data, parent);
  }
  return { folder: top, files: files.length };
}
