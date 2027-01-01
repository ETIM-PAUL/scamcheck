// Finds scams that are worded alike, even after being rewritten. Pinecone holds only a
// case id and the numbers an embedding model makes of its wording, never the words.
import { redact } from "../bot/redact.js";
import type { Store } from "../bot/store.js";
import { connector } from "../gateway.js";
import type { Case } from "../schema.js";

export type Index = {
  embed(texts: string[]): Promise<number[][]>;
  // Cases live in the default namespace; the scam playbooks have their own.
  search(vector: number[], namespace?: string): Promise<{ id: string; score: number }[]>;
  save(items: { id: string; vector: number[] }[], namespace?: string): Promise<void>;
  remove(ids: string[], namespace?: string): Promise<void>;
};

// Cosine similarity at which two texts count as the same story. Not yet measured on real cases.
export const ALIKE = 0.75;
// "Please check this" would match every other "please check this".
const ENOUGH = 40;

// What a case says: the message, or the page when the message says too little.
export function wording(record: Case, pageText: string, key: string): string | null {
  const message = (record.input.text ?? "").replaceAll("[link]", "").trim();
  const text = message.length >= ENOUGH ? message : redact(pageText.slice(0, 6000), key).text.trim();
  return text.length >= ENOUGH ? text.slice(0, 6000) : null;
}

// Saved only while the case still exists, so /forget cannot be outrun by a slow upload.
export async function remember(id: string, vector: number[], store: Store, index: Index): Promise<void> {
  if (!store.markIndexed(id)) return;
  await index.save([{ id, vector }]);
  if (store.hasCase(id)) return;
  store.queueUnindex(id);
  await tidy(store, index);
}

// Deletes what /forget left to be deleted. A failure leaves it queued for next time.
export async function tidy(store: Store, index: Index): Promise<void> {
  const ids = store.toUnindex();
  if (!ids.length) return;
  // Pages of listed websites are kept apart from people's cases.
  const pages = ids.filter((id) => id.startsWith("n_"));
  const cases = ids.filter((id) => !id.startsWith("n_"));
  if (cases.length) await index.remove(cases);
  if (pages.length) await index.remove(pages, "pages");
  store.unindexed(ids);
}

async function post<T>(provider: string, path: string, body: object, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(`${await connector(provider)}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`${provider} returned ${res.status}`);
  return (await res.json()) as T;
}

// The connector finds the index's own address from its name.
export function pinecone(name: string): Index {
  const call = <T>(path: string, body: object) =>
    post<T>("pinecone", `/indexes/${encodeURIComponent(name)}${path}`, body, { "x-pinecone-api-version": "2025-10" });
  return {
    async embed(texts) {
      const { data } = await post<{ data: { embedding: number[] }[] }>("openai", "/v1/embeddings", { model: "text-embedding-3-small", input: texts });
      return data.map((d) => d.embedding);
    },
    async search(vector, namespace) {
      const { matches = [] } = await call<{ matches?: { id: string; score: number }[] }>("/query", { vector, topK: 10, namespace });
      return matches;
    },
    async save(items, namespace) {
      await call("/vectors/upsert", { vectors: items.map(({ id, vector }) => ({ id, values: vector })), namespace });
    },
    async remove(ids, namespace) {
      await call("/vectors/delete", { ids, namespace });
    },
  };
}
