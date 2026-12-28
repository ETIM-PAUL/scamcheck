// Calls Telegram through the Sprite connector, which adds the bot token.
const GATEWAY = process.env.SPRITES_GATEWAY ?? "http://sprite.internal";

let base: string | undefined;

export async function telegram(method: string, body: unknown): Promise<void> {
  if (!base) {
    const list = await fetch(`${GATEWAY}/v1/gateway/list`, { signal: AbortSignal.timeout(20_000) });
    const { connections } = (await list.json()) as { connections: { provider: string; gateway_base_url: string }[] };
    base = connections.find((c) => c.provider === "custom_api")?.gateway_base_url;
    if (!base) throw new Error("no Telegram connector for this Sprite");
  }
  const res = await fetch(`${base}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Telegram ${method} returned ${res.status}`);
}
