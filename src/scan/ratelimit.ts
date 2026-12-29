interface Bucket {
  count: number;
  resetAt: number;
}

const ipBuckets = new Map<string, Bucket>();
const domainCooldown = new Map<string, number>();

export const IP_LIMIT = 6;
export const IP_WINDOW_MS = 10 * 60_000;
export const DOMAIN_COOLDOWN_MS = 45_000;

export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  return headers.get("x-real-ip")?.trim() || "unknown";
}

export function checkRateLimit(ip: string, domain: string, now = Date.now()): { ok: true } | { ok: false; reason: string; retryAfterSec: number } {
  const bucket = ipBuckets.get(ip);
  if (!bucket || bucket.resetAt <= now) {
    ipBuckets.set(ip, { count: 1, resetAt: now + IP_WINDOW_MS });
  } else if (bucket.count >= IP_LIMIT) {
    return {
      ok: false,
      reason: "Too many scans from this network. Try again later.",
      retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  } else {
    bucket.count += 1;
  }

  const until = domainCooldown.get(domain) ?? 0;
  if (until > now) {
    return {
      ok: false,
      reason: "This store was scanned recently. Wait a moment before scanning it again.",
      retryAfterSec: Math.max(1, Math.ceil((until - now) / 1000)),
    };
  }
  domainCooldown.set(domain, now + DOMAIN_COOLDOWN_MS);
  return { ok: true };
}

export function resetRateLimits(): void {
  ipBuckets.clear();
  domainCooldown.clear();
}
