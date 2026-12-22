import dns from "node:dns/promises";
import net from "node:net";
import { Agent, fetch } from "undici";

export interface FetchOptions {
  timeoutMs: number;
  maxBytes: number;
  userAgent: string;
  blockPrivateIps: boolean;
  accept?: string;
  maxRedirects?: number;
}

export interface FetchResult {
  finalUrl: string;
  status: number;
  contentType: string;
  body: Buffer;
}

export class FetchError extends Error {
  constructor(
    message: string,
    readonly permanent = false,
  ) {
    super(message);
  }
}

// BlockList also matches IPv4-mapped IPv6 (::ffff:…, however it is written) against the IPv4 rules.
const PRIVATE = new net.BlockList();
for (const [net4, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const) {
  PRIVATE.addSubnet(net4, bits, "ipv4");
}
for (const [net6, bits] of [
  ["::", 96], // unspecified, loopback and IPv4-compatible
  ["64:ff9b::", 96], // NAT64
  ["64:ff9b:1::", 48],
  ["2002::", 16], // 6to4, which embeds an IPv4 address
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  PRIVATE.addSubnet(net6, bits, "ipv6");
}

const isPrivateIp = (ip: string) => PRIVATE.check(ip, net.isIPv4(ip) ? "ipv4" : "ipv6");

const refused = (host: string) => new FetchError(`Refusing to fetch ${host}: it points to a private network address`, true);

/**
 * Resolves names for the connection itself, so the address that is checked is the one connected to.
 * (Checking first and letting fetch resolve again would let a hostile DNS server switch answers.)
 */
const publicOnly = new Agent({
  connect: {
    lookup(host, options, callback) {
      dns.lookup(host, { all: true }).then(
        (addrs) => {
          if (!addrs.length) return callback(new FetchError(`Could not resolve ${host}`), "", 4);
          if (addrs.some((a) => isPrivateIp(a.address))) return callback(refused(host), "", 4);
          if (options.all) return (callback as unknown as (e: null, a: typeof addrs) => void)(null, addrs);
          callback(null, addrs[0]!.address, addrs[0]!.family);
        },
        () => callback(new FetchError(`Could not resolve ${host}`), "", 4),
      );
    },
  },
});

/**
 * Fetches a URL with a timeout, a size cap, and manual redirects so every hop can be checked
 * against private address ranges (basic SSRF protection for a multi-user server).
 */
export async function safeFetch(input: string, opts: FetchOptions): Promise<FetchResult> {
  let url = new URL(input);
  const maxRedirects = opts.maxRedirects ?? 5;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      if (url.protocol !== "http:" && url.protocol !== "https:") throw new FetchError("Unsupported protocol", true);
      // An address written into the URL is connected to directly, without a lookup.
      const host = url.hostname.replace(/^\[|\]$/g, "");
      if (opts.blockPrivateIps && net.isIP(host) && isPrivateIp(host)) throw refused(host);
      let res: Awaited<ReturnType<typeof fetch>>;
      try {
        res = await fetch(url, {
          redirect: "manual",
          dispatcher: opts.blockPrivateIps ? publicOnly : undefined,
          signal: controller.signal,
          headers: {
            "user-agent": opts.userAgent,
            accept: opts.accept ?? "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "accept-language": "en-US,en;q=0.9",
          },
        });
      } catch (err) {
        if (controller.signal.aborted) throw new FetchError(`Timed out after ${opts.timeoutMs} ms`);
        const cause = (err as Error).cause;
        if (cause instanceof FetchError) throw cause;
        throw new FetchError(`Network error: ${(err as Error).message}`);
      }
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        await res.body?.cancel();
        url = new URL(res.headers.get("location")!, url);
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel();
        // 4xx (except 408/429) won't fix themselves; 5xx might.
        const permanent = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
        throw new FetchError(`HTTP ${res.status} from ${url.hostname}`, permanent);
      }
      const declared = Number(res.headers.get("content-length") ?? 0);
      if (declared > opts.maxBytes) {
        await res.body?.cancel();
        throw new FetchError(`Response too large (${declared} bytes)`, true);
      }
      const chunks: Buffer[] = [];
      let size = 0;
      if (res.body) {
        for await (const chunk of res.body) {
          size += chunk.byteLength;
          if (size > opts.maxBytes) {
            controller.abort();
            throw new FetchError(`Response larger than ${opts.maxBytes} bytes`, true);
          }
          chunks.push(Buffer.from(chunk));
        }
      }
      return {
        finalUrl: url.toString(),
        status: res.status,
        contentType: (res.headers.get("content-type") ?? "").toLowerCase(),
        body: Buffer.concat(chunks),
      };
    }
    throw new FetchError("Too many redirects", true);
  } finally {
    clearTimeout(timer);
  }
}

/** Decodes an HTML body using the charset from the header or <meta>, falling back to UTF-8. */
export function decodeHtml(body: Buffer, contentType: string): string {
  const fromHeader = /charset=([\w-]+)/i.exec(contentType)?.[1];
  const head = body.subarray(0, 2048).toString("latin1");
  const fromMeta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  const charset = (fromHeader ?? fromMeta ?? "utf-8").toLowerCase();
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}
