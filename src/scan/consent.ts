import type { Frame, Page } from "playwright-core";

const REJECT_TEXT = /reject optional|reject all|decline|necessary only|only necessary/i;
const CLOSE_TEXT = /^(close|dismiss)$/i;
const ACCEPT_TEXT = /accept all|accept|got it|allow all|i agree/i;

const REJECT_SELECTORS = [
  "#onetrust-reject-all-handler",
  "#CybotCookiebotDialogBodyButtonDecline",
  "#didomi-notice-disagree-button",
];

const CLOSE_SELECTORS = ["#onetrust-close-btn-container button", "button[aria-label*='close' i]"];

const ACCEPT_SELECTORS = [
  "#onetrust-accept-btn-handler",
  "#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll",
  "#shopify-pc__banner__btn-accept",
  "#didomi-notice-agree-button",
  "#truste-consent-button",
];

async function clickSelector(frame: Frame, selectors: string[]): Promise<string | undefined> {
  for (const selector of selectors) {
    const button = frame.locator(selector).first();
    if (!(await button.isVisible().catch(() => false))) continue;
    const clicked = await button.click({ timeout: 800 }).then(() => true).catch(() => false);
    if (clicked) return selector;
  }
  return undefined;
}

async function clickByText(frame: Frame, pattern: RegExp): Promise<string | undefined> {
  const button = frame.getByRole("button", { name: pattern }).first();
  if (await button.isVisible().catch(() => false)) {
    const clicked = await button.click({ timeout: 800 }).then(() => true).catch(() => false);
    if (clicked) return pattern.source;
  }
  const fallback = frame.locator("button, [role='button'], a").filter({ hasText: pattern }).first();
  if (await fallback.isVisible().catch(() => false)) {
    const clicked = await fallback.click({ timeout: 800 }).then(() => true).catch(() => false);
    if (clicked) return pattern.source;
  }
  return undefined;
}

async function clickShadowText(frame: Frame, pattern: RegExp): Promise<string | undefined> {
  const label = await frame
    .evaluate((source) => {
      const re = new RegExp(source, "i");
      const roots: Array<Document | ShadowRoot> = [document];
      const visit = (root: Document | ShadowRoot) => {
        for (const el of Array.from(root.querySelectorAll("*"))) {
          if (el.shadowRoot) {
            roots.push(el.shadowRoot);
            visit(el.shadowRoot);
          }
        }
      };
      visit(document);
      for (const root of roots) {
        for (const node of Array.from(root.querySelectorAll("button, [role='button'], a"))) {
          const el = node as HTMLElement;
          const text = `${el.getAttribute("aria-label") ?? ""} ${el.textContent ?? ""}`.replace(/\s+/g, " ").trim();
          if (!re.test(text)) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width < 2 || rect.height < 2) continue;
          el.click();
          return text;
        }
      }
      return "";
    }, pattern.source)
    .catch(() => "");
  return label || undefined;
}

async function dismissInFrame(frame: Frame): Promise<string | undefined> {
  return (
    (await clickSelector(frame, REJECT_SELECTORS)) ??
    (await clickByText(frame, REJECT_TEXT)) ??
    (await clickShadowText(frame, REJECT_TEXT)) ??
    (await clickSelector(frame, CLOSE_SELECTORS)) ??
    (await clickByText(frame, CLOSE_TEXT)) ??
    (await clickShadowText(frame, CLOSE_TEXT)) ??
    (await clickSelector(frame, ACCEPT_SELECTORS)) ??
    (await clickByText(frame, ACCEPT_TEXT)) ??
    (await clickShadowText(frame, ACCEPT_TEXT))
  );
}

export async function dismissConsent(page: Page): Promise<string | undefined> {
  const frames = page.frames();
  for (const frame of frames) {
    const dismissed = await dismissInFrame(frame);
    if (dismissed) return dismissed;
  }
  return undefined;
}
