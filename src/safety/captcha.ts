import type { Page } from "playwright-core";

const CAPTCHA_SELECTORS = [
  "iframe[src*='recaptcha']",
  "iframe[src*='hcaptcha']",
  "iframe[src*='turnstile']",
  "iframe[src*='challenges.cloudflare.com']",
  ".g-recaptcha",
  ".h-captcha",
  ".cf-turnstile",
  "#cf-challenge-running",
  "#challenge-form",
  "[data-sitekey]",
  "text=/verify you are human/i",
  "text=/unusual traffic/i",
];

export async function detectCaptcha(page: Page): Promise<string | undefined> {
  for (const selector of CAPTCHA_SELECTORS) {
    try {
      const loc = page.locator(selector).first();
      if (await loc.isVisible({ timeout: 250 }).catch(() => false)) {
        return selector;
      }
    } catch {
      // Selector may be invalid on some pages; keep scanning.
    }
  }
  const title = (await page.title().catch(() => "")).toLowerCase();
  if (title.includes("attention required") || title.includes("just a moment")) {
    return "challenge-title";
  }
  return undefined;
}
