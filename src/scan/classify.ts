export type OutcomeKind = "failed" | "inconclusive" | "stopped" | "blocked";

const BENIGN_THIRD_PARTY = [
  /shop\.app/i,
  /shopify\.com\/.*shop[-_]?pay/i,
  /cdn\.shopify\.com\/shopifycloud\/shop-js/i,
  /googletagmanager\.com/i,
  /google-analytics\.com/i,
  /analytics\.google\.com/i,
  /facebook\.net/i,
  /facebook\.com\/tr/i,
  /hotjar\.com/i,
  /tiktok\.com/i,
  /bing\.net/i,
  /bat\.bing\.com/i,
  /doubleclick\.net/i,
  /googlesyndication\.com/i,
  /cookielaw\.org/i,
  /onetrust\.com/i,
  /segment\.com/i,
  /segment\.io/i,
  /klaviyo\.com/i,
  /yofi/i,
  /\/g\/collect/i,
  /google-analytics\.com\/g\/collect/i,
  /\/g\/collect.*403|403.*\/g\/collect/i,
  /hotjar\.io/i,
  /hotjar\.com/i,
  /attn\.tv/i,
  /attentivemobile\.com/i,
  /attentive\.com/i,
  /web-pixels/i,
  /web_pixels/i,
  /shopifycloud\/web-pixels/i,
  /\/wpm@/i,
  /googletagmanager/i,
  /facebook\.com/i,
  /tiktok\.com/i,
  /pinterest\.com/i,
  /snapchat\.com/i,
  /ads-twitter\.com/i,
  /clarity\.ms/i,
  /bing\.com/i,
];

export function hostnameOf(value: string): string | undefined {
  try {
    if (/^https?:\/\//i.test(value)) return new URL(value).hostname.toLowerCase();
  } catch {
    return undefined;
  }
  const match = value.match(/https?:\/\/([^/\s]+)/i);
  return match?.[1]?.toLowerCase();
}

export function isFirstPartyHost(host: string, storeHost: string): boolean {
  const a = host.toLowerCase();
  const b = storeHost.toLowerCase();
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

export function isBenignThirdPartyNoise(entry: string, storeHost: string): boolean {
  if (BENIGN_THIRD_PARTY.some((pattern) => pattern.test(entry))) return true;
  const host = hostnameOf(entry);
  if (!host) {
    return /shop\.app|content security policy|csp/i.test(entry) && /shop\.app|shopify/i.test(entry);
  }
  return !isFirstPartyHost(host, storeHost) && /403|csp|content security policy|blocked/i.test(entry);
}

export function partitionNetworkEvidence(
  entries: string[],
  storeHost: string,
): { firstParty: string[]; thirdPartyNoise: string[] } {
  const firstParty: string[] = [];
  const thirdPartyNoise: string[] = [];
  for (const entry of entries) {
    if (isBenignThirdPartyNoise(entry, storeHost)) thirdPartyNoise.push(entry);
    else firstParty.push(entry);
  }
  return { firstParty, thirdPartyNoise };
}

export function classifyStepError(message: string): OutcomeKind {
  if (/robots\.txt/i.test(message)) return "stopped";
  if (/bot protection|captcha|store protection|verifying your connection/i.test(message)) return "blocked";
  if (
    /could not find|couldn't find|timed out|timeout|page visit cap|ran out of time|checkoutpulse couldn't/i.test(message)
  ) {
    return "inconclusive";
  }
  if (/dead button|4\d\d|5\d\d|could not add|unavailable|error message|not reachable|cart stayed empty|loading state|add to cart failed/i.test(message)) {
    return "failed";
  }
  return "inconclusive";
}

export function inconclusiveMessage(detail: string): string {
  return `CheckoutPulse couldn't complete this step. ${detail}`;
}
