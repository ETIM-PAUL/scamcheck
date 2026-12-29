// Turns a voice note into words. The audio is passed on and never saved.
import { connector } from "../gateway.js";
import { download, telegram } from "./telegram.js";

export const LANGUAGES = { en: "English", ha: "Hausa", yo: "Yoruba" } as const;
export type Language = keyof typeof LANGUAGES;
export type Transcript = { text: string; confidence: number };

export const MAX_SECONDS = 120;
export const MAX_BYTES = 5_000_000;

export async function transcribe(fileId: string, mimeType: string, language: Language): Promise<Transcript> {
  const file = (await telegram("getFile", { file_id: fileId })) as { file_path?: string } | undefined;
  const audio = await download(file?.file_path ?? "", MAX_BYTES);
  const url = new URL(`${await connector("deepgram")}/v1/listen`);
  // mip_opt_out keeps people's recordings out of the provider's training data.
  url.search = new URLSearchParams({ model: "nova-3", language, smart_format: "true", mip_opt_out: "true" }).toString();
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": mimeType },
    body: audio,
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`transcription returned ${res.status}`);
  const { results } = (await res.json()) as {
    results?: { channels?: { alternatives?: { transcript?: string; confidence?: number }[] }[] };
  };
  const best = results?.channels?.[0]?.alternatives?.[0];
  return { text: best?.transcript ?? "", confidence: best?.confidence ?? 0 };
}
