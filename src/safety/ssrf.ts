import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isLoopbackHost, isPrivateHost, parseTargetUrl } from "./url.js";

const BLOCKED_HOSTS = new Set([
  "metadata.google.internal",
  "metadata.google.com",
  "instance-data",
  "kubernetes",
  "kubernetes.default",
  "kubernetes.default.svc",
]);

export interface PublicUrlCheck {
  ok: boolean;
  reason?: string;
  url?: URL;
  addresses?: string[];
}

export function isBlockedAddress(address: string): boolean {
  const host = address.replace(/^\[|\]$/g, "").toLowerCase();
  if (isPrivateHost(host) || isLoopbackHost(host)) return true;
  if (host === "169.254.169.254" || host === "fd00:ec2::254") return true;
  if (isIP(host) === 4) {
    const parts = host.split(".").map(Number);
    const a = parts[0] ?? 0;
    const b = parts[1] ?? 0;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 192 && b === 0 && (parts[2] ?? 0) === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;
  }
  if (isIP(host) === 6) {
    if (host === "::" || host.startsWith("ff") || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80")) {
      return true;
    }
    if (host.startsWith("::ffff:")) {
      return isBlockedAddress(host.slice("::ffff:".length));
    }
  }
  return false;
}

export async function resolveHostAddresses(hostname: string): Promise<string[]> {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return [host];
  const records = await lookup(host, { all: true, verbatim: true });
  return records.map((record) => record.address);
}

export async function assertPublicScanUrl(
  raw: string,
  options: { allowLoopback?: boolean } = {},
): Promise<URL> {
  const parsed = parseTargetUrl(raw);
  if (!parsed.ok || !parsed.url) {
    throw new Error(parsed.reason ?? "Invalid URL.");
  }
  const url = parsed.url;
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();

  if (BLOCKED_HOSTS.has(host) || host.endsWith(".internal") || host.endsWith(".localhost")) {
    throw new Error("That host is not allowed.");
  }

  if (isLoopbackHost(host)) {
    if (options.allowLoopback) return url;
    throw new Error("Loopback and local addresses are blocked on the public scan.");
  }

  if (isPrivateHost(host) || isBlockedAddress(host)) {
    throw new Error("Private, link-local, and metadata addresses are blocked.");
  }

  let addresses: string[];
  try {
    addresses = await resolveHostAddresses(host);
  } catch {
    throw new Error("The hostname could not be resolved.");
  }
  if (addresses.length === 0) {
    throw new Error("The hostname could not be resolved.");
  }
  for (const address of addresses) {
    if (isBlockedAddress(address) && !(options.allowLoopback && isLoopbackHost(address))) {
      throw new Error("The hostname resolves to a private or reserved address.");
    }
  }
  return url;
}

export async function hostIsSafeForScan(hostname: string, allowLoopback = false): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, "");
  const literal = host.includes(":") ? `[${host}]` : host;
  try {
    await assertPublicScanUrl(`https://${literal}/`, { allowLoopback });
    return true;
  } catch {
    return false;
  }
}

export async function fetchPublic(
  raw: string,
  init: RequestInit = {},
  options: { allowLoopback?: boolean; maxRedirects?: number } = {},
): Promise<Response> {
  const maxRedirects = options.maxRedirects ?? 4;
  let current = await assertPublicScanUrl(raw, { allowLoopback: options.allowLoopback });
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const response = await fetch(current, { ...init, redirect: "manual" });
    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get("location");
    if (!location) return response;
    current = await assertPublicScanUrl(new URL(location, current).toString(), {
      allowLoopback: options.allowLoopback,
    });
  }
  throw new Error("Too many redirects while fetching a public URL.");
}
