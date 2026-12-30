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
  /\/metrics\//i,
  /\/(?:ga|gtag|collect|analytics|metrics)(?:\/|$|\?)/i,
  /[?&](?:ga|gtag|collect|analytics)=/i,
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
  /nextdoor\.com/i,
  /reddit\.com/i,
  /redditstatic\.com/i,
  /criteo\.com/i,
  /criteo\.net/i,
  /turnstile/i,
  /challenges\.cloudflare\.com/i,
  /consent-tracking-api/i,
  /consent-tracking/i,
  /trekkie/i,
  /shop_events/i,
  /shop-events/i,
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
  if (/\/cart\.js/i.test(entry) && /\b404\b/.test(entry)) return true;
  if (BENIGN_THIRD_PARTY.some((pattern) => pattern.test(entry))) return true;
  const host = hostnameOf(entry);
  if (!host) {
    return /shop\.app|content security policy|csp/i.test(entry) && /shop\.app|shopify/i.test(entry);
  }
  return !isFirstPartyHost(host, storeHost) && /\b4\d\d\b|csp|content security policy|blocked/i.test(entry);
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
  if (/bot protection|captcha|store protection|blocks automated visitors|verifying your connection|verifying your browser|security checkpoint/i.test(message)) return "blocked";
  if (
    /could not find|couldn't find|timed out|timeout|page visit cap|ran out of time|checkoutpulse couldn't/i.test(message)
  ) {
    return "inconclusive";
  }
  if (/dead button|4\d\d|5\d\d|could not add|unavailable|no longer available|error message|not reachable|cart stayed empty|no items in the cart|loading state|add to cart failed|product page returned/i.test(message)) {
    return "failed";
  }
  return "inconclusive";
}

export function inconclusiveMessage(detail: string): string {
  return `CheckoutPulse couldn't complete this step. ${detail}`;
}

export function plainStepError(message: string): string {
  if (/intercepts pointer events/i.test(message)) {
    return inconclusiveMessage("A popup or cart drawer covered the control.");
  }
  if (/Timeout \d+ms exceeded|locator\.|page\.click|waiting for|Call log:/i.test(message)) {
    return inconclusiveMessage("A control did not respond in time.");
  }
  if (/Target closed|page has been closed|browser has been closed/i.test(message)) {
    return inconclusiveMessage("The page closed before this step finished.");
  }
  if (/net::ERR_/i.test(message)) {
    return inconclusiveMessage("The store page could not be loaded.");
  }
  return message;
}
