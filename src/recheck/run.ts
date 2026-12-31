// The daily job: visit links from risky cases again and warn once if a scam changes or moves.
import { randomUUID } from "node:crypto";
import type { Alert, Case, Risk } from "../schema.js";
import type { Store } from "../bot/store.js";
import { check } from "../scam/check.js";
import type { Sources } from "../scam/sources.js";
import { compare, snapshotOf } from "./snapshot.js";

export const QUIET_DAYS = 14;
const PER_RUN = 100;
const DOWN_TIMES = 2; // failed checks in a row before a site is called offline
const KNOWN_GOOD = "https://example.com";
const RANK: Record<Risk, number> = { not_enough_information: 0, no_warning_signs: 1, suspicious: 2, high: 3 };

export const worthWatching = (record: Case) =>
  record.input.links.length > 0 && (record.verdict?.risk === "high" || record.verdict?.risk === "suspicious");

function message(record: Case, reason: Alert["reason"], domain: string): string {
  if (reason === "offline") {
    return `🎉 The scam you flagged (${record.id}) no longer opens. I could not reach it on my last two checks, so it may have been taken down. It can come back, so still do not trust it.`;
  }
  const what = {
    moved: `now leads to a different website, ${domain.replaceAll(".", "[.]")}`,
    risk_raised: "now shows stronger warning signs",
    page_changed: "has changed",
  }[reason];
  return `⚠️ The link you sent (${record.id}) ${what}. Do not sign in, pay or share any code there. If you already have, send /paid.`;
}

type Options = { store: Store; sources: Sources; send: (chatId: number, text: string) => Promise<void>; key: string; now?: number; knownGood?: string };

export async function recheck({ store, sources, send, key, now = Date.now(), knownGood = KNOWN_GOOD }: Options) {
  const done = { checked: 0, alerts: 0, closed: 0 };

  // An alert that could not be delivered is tried again, not raised again.
  async function deliver(chatId: number, record: Case) {
    for (const alert of record.alerts.filter((a) => !a.sentAt)) {
      try {
        await send(chatId, alert.text);
      } catch (error) {
        console.error("alert not sent:", error instanceof Error ? error.message : "unknown");
        continue;
      }
      alert.sentAt = new Date(now).toISOString();
      store.update(record);
      done.alerts++;
    }
  }

  const alert = (reason: Alert["reason"], record: Case, domain: string): Alert => ({
    id: `alert_${randomUUID().slice(0, 8)}`,
    reason,
    text: message(record, reason, domain),
    createdAt: new Date(now).toISOString(),
    sentAt: null,
  });
  for (const { chatId, record } of store.unsentClosed()) await deliver(chatId, record);

  // If our own browser is offline, every site would look gone. Asked once, and only when needed.
  let online: Promise<boolean> | undefined;
  const browserWorks = () => (online ??= sources.visit(knownGood).then((v) => !v.error, () => false));

  for (const { chatId, record, seen, changedAt } of store.watched(PER_RUN)) {
    await deliver(chatId, record);
    if (now - changedAt > QUIET_DAYS * 86_400_000) {
      store.update({ ...record, status: "closed" });
      done.closed++;
      continue;
    }
    done.checked++;
    // A page that cannot be opened is not a change, and is not proof it is gone.
    const visit = await sources.visit(record.input.links[0]!).catch(() => null);
    if (!visit) continue;
    if (visit.error || (visit.status ?? 200) >= 400) {
      // Only a page that did open before can be said to have gone.
      if (!seen.length || !(await browserWorks()) || store.markDown(record.id) < DOWN_TIMES) continue;
      const closed: Case = { ...record, status: "closed" };
      closed.alerts = [...record.alerts, alert("offline", record, "")];
      if (store.update(closed)) await deliver(chatId, closed);
      continue;
    }
    store.markUp(record.id);
    const look = snapshotOf(visit);
    const change = compare(seen, look);
    if (!seen.length) store.saveWatch(record.id, [look], changedAt);
    if (!change) continue;

    // Only a changed page is scored again, to keep AI costs down. A verdict is never lowered.
    const { record: again } = await check(record, { ...sources, visit: async () => visit }, {
      key,
      pastHighRisk: (value) => store.pastHighRisk(value, record.id),
    });
    const raised = RANK[again.verdict!.risk] > RANK[record.verdict!.risk];
    const reason = raised ? "risk_raised" : change;
    const next: Case = raised ? { ...record, verdict: again.verdict, evidence: again.evidence } : record;
    next.alerts = [...record.alerts, alert(reason, record, look.domain)];
    // False means the person deleted the case while we were looking.
    if (!store.update(next)) continue;
    store.saveWatch(record.id, [...seen, look].slice(-5), now);
    await deliver(chatId, next);
  }
  return done;
}
