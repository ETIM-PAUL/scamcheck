// Finds a Sprite connector. The gateway adds the key, so none lives in this code.
const GATEWAY = process.env.SPRITES_GATEWAY ?? "http://sprite.internal";

type Connection = { provider: string; gateway_base_url: string; base_api_url?: string };

// Custom connectors share one provider name, so those are told apart by the address they call.
export async function connector(provider: string, apiUrl?: string): Promise<string> {
  const res = await fetch(`${GATEWAY}/v1/gateway/list`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`connector list returned ${res.status}`);
  const { connections } = (await res.json()) as { connections: Connection[] };
  const found = connections.find(
    (c) => c.provider === provider && (!apiUrl || c.base_api_url?.replace(/\/+$/, "") === apiUrl),
  );
  if (!found) throw new Error(`no ${apiUrl ?? provider} connector for this Sprite`);
  return found.gateway_base_url;
}
