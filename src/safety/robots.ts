export interface RobotsDecision {
  allowed: boolean;
  notes: string[];
}

interface Rule {
  allow: boolean;
  path: string;
}

export function parseRobots(body: string, userAgent = "checkoutpulse"): { rules: Rule[]; sitemaps: string[] } {
  const lines = body.split(/\r?\n/);
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let current: { agents: string[]; rules: Rule[] } | null = null;
  const sitemaps: string[] = [];

  for (const raw of lines) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key === "user-agent") {
      if (!current || current.rules.length > 0) {
        current = { agents: [value.toLowerCase()], rules: [] };
        groups.push(current);
      } else {
        current.agents.push(value.toLowerCase());
      }
    } else if (key === "disallow" || key === "allow") {
      if (!current) {
        current = { agents: ["*"], rules: [] };
        groups.push(current);
      }
      current.rules.push({ allow: key === "allow", path: value });
    } else if (key === "sitemap") {
      sitemaps.push(value);
    }
  }

  const ua = userAgent.toLowerCase();
  const specific = groups.filter((g) => g.agents.some((a) => a !== "*" && ua.includes(a)));
  const star = groups.filter((g) => g.agents.includes("*"));
  const chosen = specific.length > 0 ? specific : star;
  return { rules: chosen.flatMap((g) => g.rules), sitemaps };
}

export function pathAllowed(pathname: string, rules: Rule[]): boolean {
  let winner: Rule | undefined;
  for (const rule of rules) {
    if (!rule.path) continue;
    if (pathname.startsWith(rule.path) || matchRobots(pathname, rule.path)) {
      if (!winner || rule.path.length >= winner.path.length) {
        winner = rule;
      }
    }
  }
  if (!winner) return true;
  return winner.allow;
}

function matchRobots(pathname: string, pattern: string): boolean {
  if (!pattern.includes("*") && !pattern.endsWith("$")) {
    return pathname.startsWith(pattern);
  }
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\\\$$/, "$");
  return new RegExp(`^${escaped}`).test(pathname);
}

export async function checkRobots(
  target: URL,
  paths: string[],
  fetchImpl: typeof fetch = fetch,
): Promise<RobotsDecision> {
  const robotsUrl = new URL("/robots.txt", target.origin);
  const notes: string[] = [];
  try {
    const res = await fetchImpl(robotsUrl, {
      redirect: "follow",
      headers: { "user-agent": "CheckoutPulse/0.2 (+https://github.com/yipyipperton/checkoutpulse; public quick scan)" },
    });
    if (res.status === 404) {
      notes.push("No robots.txt found (404). Continuing with default allow.");
      return { allowed: true, notes };
    }
    if (!res.ok) {
      notes.push(`robots.txt returned HTTP ${res.status}. Treating as unavailable and continuing cautiously.`);
      return { allowed: true, notes };
    }
    const body = await res.text();
    const { rules } = parseRobots(body);
    const blocked = paths.filter((p) => !pathAllowed(p, rules));
    if (blocked.length > 0) {
      notes.push(`robots.txt disallows: ${blocked.join(", ")}`);
      return { allowed: false, notes };
    }
    notes.push("robots.txt allows the paths this audit needs.");
    return { allowed: true, notes };
  } catch (err) {
    notes.push(`Could not fetch robots.txt (${err instanceof Error ? err.message : String(err)}). Continuing with default allow.`);
    return { allowed: true, notes };
  }
}
