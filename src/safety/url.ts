import { isIP } from "node:net";

const PRIVATE_V4 = [
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^0\./,
];

export interface UrlCheck {
  ok: boolean;
  reason?: string;
  url?: URL;
  isLocalFixture: boolean;
}

export function parseTargetUrl(raw: string): UrlCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "The target is not a valid absolute URL.", isLocalFixture: false };
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: "Only http and https URLs are allowed.", isLocalFixture: false };
  }

  if (url.username || url.password) {
    return { ok: false, reason: "URLs with embedded credentials are not allowed.", isLocalFixture: false };
  }

  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const isLocalFixture = isLoopbackHost(host);

  if (!isLocalFixture && isPrivateHost(host)) {
    return {
      ok: false,
      reason: "Private-network targets are blocked except the local fixture store on loopback.",
      isLocalFixture: false,
    };
  }

  return { ok: true, url, isLocalFixture };
}

export function isLoopbackHost(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "0:0:0:0:0:0:0:1";
}

export function isPrivateHost(host: string): boolean {
  if (isLoopbackHost(host)) return true;
  if (host.endsWith(".local") || host.endsWith(".internal") || host === "metadata.google.internal") {
    return true;
  }
  const ipVersion = isIP(host);
  if (ipVersion === 4) {
    return PRIVATE_V4.some((re) => re.test(host));
  }
  if (ipVersion === 6) {
    const normalized = host.toLowerCase();
    return (
      normalized === "::1" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe80") ||
      normalized.startsWith("::ffff:127.") ||
      normalized.startsWith("::ffff:10.") ||
      normalized.startsWith("::ffff:192.168.")
    );
  }
  return false;
}

export function assertAuthorizedTarget(raw: string, authorized: boolean): URL {
  const check = parseTargetUrl(raw);
  if (!check.ok || !check.url) {
    throw new Error(check.reason ?? "Invalid URL.");
  }
  if (!check.isLocalFixture && !authorized) {
    throw new Error(
      "Refusing to audit a non-localhost store without explicit authorization. Pass --authorized only if you own the store or have written permission to test it.",
    );
  }
  return check.url;
}
