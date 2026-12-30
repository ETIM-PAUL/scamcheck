// Calls Telegram through Sprite connectors, which add the bot token.
import { connector } from "../gateway.js";

// Methods and files live at different addresses, so each has its own connector.
const METHODS = "https://api.telegram.org";
const FILES = "https://api.telegram.org/file";

const bases = new Map<string, string>();
async function baseFor(api: string): Promise<string> {
  const base = bases.get(api) ?? (await connector("custom_api", api));
  bases.set(api, base);
  return base;
}

export async function telegram(method: string, body: unknown): Promise<unknown> {
  const form = body instanceof FormData;
  const res = await fetch(`${await baseFor(METHODS)}/${method}`, {
    method: "POST",
    // fetch writes the multipart header itself for a form.
    headers: form ? {} : { "content-type": "application/json" },
    body: form ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Telegram ${method} returned ${res.status}`);
  return ((await res.json().catch(() => null)) as { result?: unknown } | null)?.result;
}

// A file somebody sent, by the path getFile gives for it.
export async function download(path: string, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!/^[\w-]+(\/[\w.-]+)+$/.test(path) || path.includes("..")) throw new Error("unexpected file path");
  const res = await fetch(`${await baseFor(FILES)}/${path}`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Telegram file download returned ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > limit) throw new Error("the file is too large");
  return bytes;
}

export async function sendVideo(chatId: number, video: string, caption: string): Promise<void> {
  const form = new FormData();
  form.set("chat_id", String(chatId));
  form.set("caption", caption);
  form.set("video", new Blob([Buffer.from(video, "base64")], { type: "video/mp4" }), "trap.mp4");
  await telegram("sendVideo", form);
}

export async function sendPhotos(chatId: number, photos: { image: string; caption: string }[]): Promise<void> {
  const form = new FormData();
  form.set("chat_id", String(chatId));
  photos.forEach((p, i) => form.set(`photo${i}`, new Blob([Buffer.from(p.image, "base64")], { type: "image/png" }), `${i + 1}.png`));
  // An album needs at least two pictures.
  if (photos.length === 1) {
    form.set("photo", form.get("photo0")!);
    form.delete("photo0");
    form.set("caption", photos[0]!.caption);
    return void (await telegram("sendPhoto", form));
  }
  form.set("media", JSON.stringify(photos.map((p, i) => ({ type: "photo", media: `attach://photo${i}`, caption: p.caption }))));
  await telegram("sendMediaGroup", form);
}
