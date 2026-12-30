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
  if (title.includes("attention required") || title.includes("just a moment") || title.includes("verifying your connection")) {
    return "challenge-title";
  }
  const body = (
    await page
      .locator("body")
      .innerText({ timeout: 400 })
      .catch(() => "")
  ).toLowerCase();
  if (
    /verifying your connection|your connection needs to be verified|verify you are human|too many requests|error 429|access denied/.test(
      body,
    )
  ) {
    return "bot-verification";
  }
  return undefined;
}

export function botProtectionMessage(): string {
  return "Blocked by store protection.";
}
