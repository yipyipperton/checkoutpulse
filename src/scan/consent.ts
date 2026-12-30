import type { Page } from "playwright-core";

const REJECT_SELECTORS = [
  "#onetrust-reject-all-handler",
  "#CybotCookiebotDialogBodyButtonDecline",
  "#didomi-notice-disagree-button",
  "button:has-text('Reject all')",
  "button:has-text('Necessary only')",
  "button:has-text('Only necessary')",
];

const CLOSE_SELECTORS = [
  "#onetrust-close-btn-container button",
  "#CybotCookiebotDialogBodyButtonDecline",
  "[aria-label*='cookie' i] button[aria-label*='close' i]",
  "[role='dialog'][aria-label*='cookie' i] button[aria-label*='close' i]",
];

const ACCEPT_SELECTORS = [
  "#onetrust-accept-btn-handler",
  "#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll",
  "#shopify-pc__banner__btn-accept",
  "#didomi-notice-agree-button",
  "#truste-consent-button",
  "button:has-text('Accept all')",
  "button:has-text('Allow all')",
  "button:has-text('Accept cookies')",
  "button:has-text('I agree')",
];

async function clickFirst(page: Page, selectors: string[]): Promise<string | undefined> {
  for (const selector of selectors) {
    const button = page.locator(selector).first();
    if (!(await button.isVisible().catch(() => false))) continue;
    await button.click({ timeout: 800 }).catch(() => undefined);
    return selector;
  }
  return undefined;
}

export async function dismissConsent(page: Page): Promise<string | undefined> {
  const banner = page
    .locator(
      "#onetrust-banner-sdk, #onetrust-consent-sdk, #CybotCookiebotDialog, #shopify-pc__banner, #didomi-notice, #truste-consent-track, [data-testid='consent-banner'], [role='dialog'][aria-label*='cookie' i]",
    )
    .first();
  const visible = await banner.isVisible().catch(() => false);
  if (!visible) return undefined;
  return (await clickFirst(page, REJECT_SELECTORS)) ?? (await clickFirst(page, CLOSE_SELECTORS)) ?? (await clickFirst(page, ACCEPT_SELECTORS));
}
