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

const dismissalLog = new WeakMap<Page, string[]>();
const dismissalLocks = new WeakMap<Page, Promise<void>>();

function rememberDismissal(page: Page, label: string): void {
  const list = dismissalLog.get(page) ?? [];
  list.push(label);
  dismissalLog.set(page, list);
}

export async function takeConsentDismissals(page: Page): Promise<string[]> {
  const list = [...(dismissalLog.get(page) ?? [])];
  dismissalLog.set(page, []);
  if (page.isClosed()) return list;
  for (const frame of page.frames()) {
    const fromPage = await frame
      .evaluate(() => {
        const state = window as unknown as { __cpConsentDismissals?: string[] };
        const found = state.__cpConsentDismissals ?? [];
        state.__cpConsentDismissals = [];
        return found;
      })
      .catch(() => [] as string[]);
    list.push(...fromPage);
  }
  return list;
}

const CONSENT_OBSERVER = `(() => {
  const state = window;
  if (state.__cpConsentWatch) return;
  state.__cpConsentWatch = true;
  state.__cpConsentDismissals = state.__cpConsentDismissals || [];
  const reject = /reject optional|reject all|decline|necessary only|only necessary/i;
  const close = /^(close|dismiss)$/i;
  const accept = /accept all|accept|got it|allow all|i agree/i;
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    return rect.width >= 2 && rect.height >= 2;
  };
  const labelOf = (el) => ((el.getAttribute("aria-label") || "") + " " + (el.textContent || "")).replace(/\\s+/g, " ").trim();
  const roots = () => {
    const found = [document];
    const visit = (root) => {
      for (const el of Array.from(root.querySelectorAll("*"))) {
        if (el.shadowRoot) {
          found.push(el.shadowRoot);
          visit(el.shadowRoot);
        }
      }
    };
    visit(document);
    return found;
  };
  const inConsentUi = (el) => Boolean(el.closest("[role='dialog'], [data-testid='consent-banner'], [id*='cookie' i], [class*='cookie' i], [id*='consent' i], [class*='consent' i], [id*='onetrust' i], [class*='onetrust' i], #shopify-pc__banner"));
  const clickMatch = (pattern) => {
    for (const root of roots()) {
      for (const node of Array.from(root.querySelectorAll("button, [role='button'], a"))) {
        const text = labelOf(node);
        if (!pattern.test(text) || !visible(node) || !inConsentUi(node)) continue;
        node.click();
        const label = text || pattern.source;
        state.__cpConsentDismissals.push(label);
        if (typeof state.__cpRecordConsent === "function") state.__cpRecordConsent(label);
        return true;
      }
    }
    return false;
  };
  const dismiss = () => clickMatch(reject) || clickMatch(close) || clickMatch(accept);
  const watchShadows = () => {
    for (const root of roots()) {
      if (root !== document && !root.__cpObserved) {
        root.__cpObserved = true;
        observer.observe(root, { childList: true, subtree: true });
      }
    }
  };
  const observer = new MutationObserver(() => {
    watchShadows();
    dismiss();
  });
  const start = () => {
    observer.observe(document.documentElement || document, { childList: true, subtree: true });
    watchShadows();
    dismiss();
  };
  if (document.documentElement) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
  setInterval(() => {
    watchShadows();
    dismiss();
  }, 250);
})();`;

const observerInstalled = new WeakSet<Page>();

export async function installConsentObserver(page: Page): Promise<void> {
  if (!observerInstalled.has(page)) {
    observerInstalled.add(page);
    await page.exposeFunction("__cpRecordConsent", (label: string) => {
      rememberDismissal(page, String(label || "consent"));
    });
    await page.addInitScript(CONSENT_OBSERVER);
  }
  if (!page.isClosed()) {
    for (const frame of page.frames()) {
      await frame.evaluate(CONSENT_OBSERVER).catch(() => undefined);
    }
  }
}

async function withDismissalLock<T>(page: Page, work: () => Promise<T>): Promise<T> {
  const previous = dismissalLocks.get(page) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  dismissalLocks.set(
    page,
    previous.then(() => current),
  );
  await previous;
  try {
    return await work();
  } finally {
    release();
  }
}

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
  return withDismissalLock(page, async () => {
    if (page.isClosed()) return undefined;
    const frames = page.frames();
    for (const frame of frames) {
      const dismissed = await dismissInFrame(frame);
      if (dismissed) {
        rememberDismissal(page, dismissed);
        return dismissed;
      }
    }
    return undefined;
  });
}

export async function startConsentWatcher(page: Page): Promise<() => void> {
  const install = () => {
    void installConsentObserver(page).catch(() => undefined);
  };
  await installConsentObserver(page);
  page.on("framenavigated", install);
  return () => {
    page.off("framenavigated", install);
  };
}
