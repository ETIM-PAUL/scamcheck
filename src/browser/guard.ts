// The only way out for the browser: an HTTP proxy that refuses private addresses.
// It resolves names itself and connects to the checked IP, so redirects and
// DNS rebinding cannot slip past.
import http from "node:http";
import net from "node:net";
import { lookup } from "node:dns/promises";
import type { Duplex } from "node:stream";

const v4 = new net.BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) v4.addSubnet(address, prefix, "ipv4");

// IPv6: allow global unicast only, minus ranges that tunnel to or document other addresses.
const v6Global = new net.BlockList();
v6Global.addSubnet("2000::", 3, "ipv6");
const v6Special = new net.BlockList();
v6Special.addSubnet("2001::", 23, "ipv6");
v6Special.addSubnet("2001:db8::", 32, "ipv6");
v6Special.addSubnet("2002::", 16, "ipv6");

export function isPublicAddress(address: string): boolean {
  if (net.isIPv4(address)) return !v4.check(address, "ipv4");
  if (net.isIPv6(address)) return v6Global.check(address, "ipv6") && !v6Special.check(address, "ipv6");
  return false;
}

export const MAX_LISTED = 50;

export type GuardOptions = {
  // Tests only: exact "host:port" targets that may be private.
  allow?: string[];
  resolve?: (host: string) => Promise<string[]>;
};

const resolveAll = async (host: string) => (await lookup(host, { all: true })).map((a) => a.address);

export async function startGuard({ allow = [], resolve = resolveAll }: GuardOptions = {}) {
  const blocked: string[] = [];
  const sockets = new Set<Duplex>();
  // Once sealed, nothing leaves again.
  let sealed = false;

  async function check(host: string, port: number): Promise<string> {
    if (sealed) throw new Error("blocked");
    const name = host.replace(/^\[|\]$/g, "");
    const addresses = net.isIP(name) ? [name] : await resolve(name);
    const allowed = allow.includes(`${host}:${port}`);
    if (!allowed && (![80, 443].includes(port) || !addresses.length || !addresses.every(isPublicAddress))) {
      // A hostile page can ask thousands of times, so only a few different targets are kept.
      if (blocked.length < MAX_LISTED && !blocked.includes(`${host}:${port}`)) blocked.push(`${host}:${port}`);
      throw new Error("blocked");
    }
    // Sealed while the name was being looked up.
    if (sealed) throw new Error("blocked");
    return addresses[0]!;
  }

  // Plain HTTP arrives as an absolute URL.
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url!);
      if (url.protocol !== "http:") throw new Error("unsupported");
      const port = Number(url.port || 80);
      const address = await check(url.hostname, port);
      const upstream = http.request(
        { host: address, port, path: url.pathname + url.search, method: req.method, headers: req.headers },
        (answer) => {
          res.writeHead(answer.statusCode!, answer.headers);
          answer.pipe(res);
        },
      );
      upstream.on("error", () => res.destroy());
      req.pipe(upstream);
    } catch {
      res.writeHead(403, { "content-type": "text/plain" }).end("Blocked by ScamCheck");
    }
  });

  // HTTPS and WebSockets arrive as CONNECT tunnels.
  server.on("connect", async (req, client, head) => {
    client.on("error", () => client.destroy());
    try {
      const url = new URL(`http://${req.url}`);
      const port = Number(url.port || 80);
      const address = await check(url.hostname, port);
      const upstream = net.connect(port, address, () => {
        if (sealed) return void upstream.destroy();
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        upstream.write(head);
        upstream.pipe(client).pipe(upstream);
      });
      sockets.add(upstream);
      upstream.on("error", () => client.destroy());
      client.on("close", () => upstream.destroy());
    } catch {
      client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    }
  });
  server.on("connection", (socket) => sockets.add(socket));

  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`,
    blocked,
    seal() {
      sealed = true;
      for (const socket of sockets) socket.destroy();
    },
    close() {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}
