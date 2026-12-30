import type { Page } from "playwright-core";

const CAPTCHA_SELECTORS = [
  "iframe[src*='recaptcha']",
  "iframe[src*='hcaptcha']",
  "iframe[src*='turnstile']",
  "iframe[src*='challenges.cloudflare.com']",
  "iframe[src*='challenge-platform']",
  ".g-recaptcha",
  ".h-captcha",
  ".cf-turnstile",
  "#cf-challenge-running",
  "#challenge-form",
  "#challenge-platform",
  "[data-sitekey]",
  "text=/verify you are human/i",
  "text=/unusual traffic/i",
];

const mainDocumentStatus = new WeakMap<Page, number>();

export function rememberMainDocumentStatus(page: Page, status: number): void {
  mainDocumentStatus.set(page, status);
}

export function mainDocumentStatusOf(page: Page): number | undefined {
  return mainDocumentStatus.get(page);
}

export function botProtectionMessage(): string {
  return "This store blocks automated visitors.";
}

export async function detectCaptcha(page: Page): Promise<string | undefined> {
  const status = mainDocumentStatus.get(page);
  if (status === 429 || status === 403) return `http-${status}`;

  const title = (await page.title().catch(() => "")).toLowerCase();
  if (
    /attention required|just a moment|verifying your connection|verifying your browser|security checkpoint|access denied|challenge-platform/.test(
      title,
    )
  ) {
    return "challenge-title";
  }

  const body = (
    await page
      .locator("body")
      .innerText({ timeout: 250 })
      .catch(() => "")
  ).toLowerCase();
  if (
    /verifying your connection|your connection needs to be verified|verifying your browser|security checkpoint|verify you are human|too many requests|error 429|access denied|challenge-platform|cf-browser-verification|vercel security|perimeterx|datadome|akamai/.test(
      body,
    )
  ) {
    return "bot-verification";
  }

  const marker = await page
    .evaluate(() => {
      const html = document.documentElement?.innerHTML?.slice(0, 20_000) ?? "";
      return /challenge-platform|cf-turnstile|vercel.*security|security checkpoint|_pxCaptcha|datadome|akamai.*bot/i.test(html);
    })
    .catch(() => false);
  if (marker) return "bot-marker";

  for (const selector of CAPTCHA_SELECTORS) {
    try {
      const loc = page.locator(selector).first();
      if (await loc.isVisible().catch(() => false)) {
        return selector;
      }
    } catch {
      // Selector may be invalid on some pages; keep scanning.
    }
  }
  return undefined;
}
