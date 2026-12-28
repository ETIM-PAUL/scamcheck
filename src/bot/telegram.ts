// Calls Telegram through the Sprite connector, which adds the bot token.
const GATEWAY = process.env.SPRITES_GATEWAY ?? "http://sprite.internal";

let base: string | undefined;

export async function telegram(method: string, body: unknown): Promise<void> {
  const form = body instanceof FormData;
  if (!base) {
    const list = await fetch(`${GATEWAY}/v1/gateway/list`, { signal: AbortSignal.timeout(20_000) });
    const { connections } = (await list.json()) as { connections: { provider: string; gateway_base_url: string }[] };
    base = connections.find((c) => c.provider === "custom_api")?.gateway_base_url;
    if (!base) throw new Error("no Telegram connector for this Sprite");
  }
  const res = await fetch(`${base}/${method}`, {
    method: "POST",
    // fetch writes the multipart header itself for a form.
    headers: form ? {} : { "content-type": "application/json" },
    body: form ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Telegram ${method} returned ${res.status}`);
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
    return telegram("sendPhoto", form);
  }
  form.set("media", JSON.stringify(photos.map((p, i) => ({ type: "photo", media: `attach://photo${i}`, caption: p.caption }))));
  return telegram("sendMediaGroup", form);
}
