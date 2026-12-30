import type { Frame, Page } from "playwright-core";

const dismissalLog = new WeakMap<Page, string[]>();
const dismissalLocks = new WeakMap<Page, Promise<void>>();
const scanDismissals = new WeakMap<Page, number>();
const reportedDismissals = new WeakMap<Page, Set<string>>();

const CONSENT_DISMISS = `(() => {
  const state = window;
  state.__cpConsentDismissals = state.__cpConsentDismissals || [];
  state.__cpConsentAttempts = state.__cpConsentAttempts || 0;
  const reject = /reject optional|reject all|\breject\b|decline|necessary only|only necessary|necessary cookies only|necessary cookies|only essential|essential only|essential cookies|accept only essential|accept essential|confirm my choices|use necessary|necessary only/i;
  const close = /^(close|dismiss|×|✕|x)$/i;
  const closeAria = /close|dismiss/i;
  const accept = /accept all cookies|accept all|accept|got it|allow all|i agree/i;
  const settings = /cookie settings|cookies settings|manage cookies|manage preferences|manage|customize/i;
  const popupDismiss = /no,?\s*thanks|maybe later|continue without|not now|no thank/i;
  const consentHint = /cookie|consent|privacy|onetrust|cookiebot|didomi|truste|shopify-pc/i;
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    return rect.width >= 2 && rect.height >= 2;
  };
  const labelOf = (el) => {
    const text = (el.textContent || "").replace(/\\s+/g, " ").trim();
    const aria = (el.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim();
    return text || aria;
  };
  const rootsOf = (doc) => {
    const found = [doc];
    const visit = (root) => {
      for (const el of Array.from(root.querySelectorAll("*"))) {
        if (el.shadowRoot) {
          found.push(el.shadowRoot);
          visit(el.shadowRoot);
        }
      }
    };
    visit(doc);
    return found;
  };
  const buttonsIn = (container) => {
    const found = [];
    const collect = (root) => {
      for (const node of Array.from(root.querySelectorAll("button, [role='button'], a"))) found.push(node);
      for (const el of Array.from(root.querySelectorAll("*"))) {
        if (el.shadowRoot) collect(el.shadowRoot);
      }
    };
    collect(container);
    if (container.shadowRoot) collect(container.shadowRoot);
    return found;
  };
  const containerVisible = (container) => {
    if (visible(container) || container.getClientRects().length > 0) return true;
    if (container.shadowRoot) return buttonsIn(container).some((node) => visible(node));
    return false;
  };
  const pick = (container, allowClose) => {
    const buttons = buttonsIn(container).filter((node) => visible(node) && !node.disabled);
    const match = (pattern) => buttons.find((node) => pattern.test(labelOf(node)));
    return match(reject) || match(settings) || (allowClose ? match(close) : null) || match(accept) || null;
  };
  const containersIn = (doc) => {
    const found = [];
    for (const root of rootsOf(doc)) {
      for (const node of Array.from(root.querySelectorAll("[data-testid='consent-banner'], [id*='cookie' i], [class*='cookie' i], [id*='consent' i], [class*='consent' i], [id*='privacy' i], [class*='privacy' i], [id*='onetrust' i], [class*='onetrust' i], #shopify-pc__banner, [role='dialog'], [aria-modal='true']"))) {
        if (!found.includes(node)) found.push(node);
      }
    }
    return found;
  };
  const record = (label) => {
    state.__cpConsentDismissals.push(label);
    if (typeof state.__cpRecordConsent === "function") state.__cpRecordConsent(label);
  };
  const hidden = (container) => {
    if (!container || !container.isConnected) return true;
    if (container.hidden) return true;
    const style = container.ownerDocument && container.ownerDocument.defaultView ? container.ownerDocument.defaultView.getComputedStyle(container) : null;
    if (style && (style.display === "none" || style.visibility === "hidden" || style.opacity === "0")) return true;
    return !containerVisible(container);
  };
  const finishIfHidden = (container, label) => {
    if (!hidden(container)) {
      state.__cpConsentPending = { label: label };
      return "";
    }
    record(label);
    state.__cpConsentDone = true;
    state.__cpConsentPending = null;
    return label;
  };
  if (state.__cpConsentPending && state.__cpConsentPending.label) {
    const pendingNode = Array.from(document.querySelectorAll("[data-cp-consent-pending='1']"))[0];
    if (!pendingNode || hidden(pendingNode)) {
      const label = state.__cpConsentPending.label;
      state.__cpConsentPending = null;
      record(label);
      state.__cpConsentDone = true;
      return label;
    }
  }
  const dismissDoc = (doc, frameConsent) => {
    for (const container of containersIn(doc)) {
      if (container.getAttribute && container.getAttribute("data-cp-consent-dismissed") === "1") continue;
      const marker = ((container.id || "") + " " + (container.className || "") + " " + ((container.getAttribute && container.getAttribute("aria-label")) || "") + " " + (container.textContent || "")).slice(0, 400);
      const dialogOnly = container.matches && container.matches("[role='dialog'], [aria-modal='true']");
      if (dialogOnly && !consentHint.test(marker) && !frameConsent) continue;
      if (!containerVisible(container)) continue;
      if (container.getAttribute && container.getAttribute("data-cp-consent-tried") === "1") continue;
      const preferencePanel = /storage preferences|cookie preferences|privacy preferences|manage preferences/i.test(marker);
      if (preferencePanel) {
        const buttons = buttonsIn(container).filter((node) => visible(node) && !node.disabled);
        const rejectBtn = buttons.find((node) => /reject all|reject optional|necessary only|confirm my choices/i.test(labelOf(node)));
        const saveBtn = buttons.find((node) => /save preferences|save my choices|save settings|confirm my choices/i.test(labelOf(node)));
        if (!rejectBtn && saveBtn) {
          for (const toggle of Array.from(container.querySelectorAll("input[type='checkbox'], [role='switch']"))) {
            const on = toggle.checked === true || toggle.getAttribute("aria-checked") === "true";
            if (on) toggle.click();
          }
        }
        const choice = rejectBtn || saveBtn;
        if (choice) {
          const label = labelOf(choice) || "Save preferences";
          if (container.setAttribute) {
            container.setAttribute("data-cp-consent-tried", "1");
            container.setAttribute("data-cp-consent-pending", "1");
          }
          state.__cpConsentAttempts += 1;
          choice.click();
          return finishIfHidden(container, label);
        }
      }
      const button = pick(container, true);
      if (!button) continue;
      const label = labelOf(button) || "consent";
      if (settings.test(label) && !reject.test(label) && !accept.test(label) && !close.test(label)) {
        state.__cpConsentAttempts += 1;
        button.click();
        return "";
      }
      const identity = ((container.id || "") + " " + (container.className || "") + " " + ((container.getAttribute && container.getAttribute("aria-label")) || "")).slice(0, 200);
      const consentContainer = consentHint.test(identity) || (container.getAttribute && container.getAttribute("data-testid") === "consent-banner") || (/cookie|consent/i.test(marker) && buttonsIn(container).some((node) => reject.test(labelOf(node)) || accept.test(labelOf(node))));
      if (close.test(label) && !consentContainer) continue;
      if (container.setAttribute) {
        container.setAttribute("data-cp-consent-tried", "1");
        container.setAttribute("data-cp-consent-pending", "1");
      }
      state.__cpConsentAttempts += 1;
      button.click();
      const recorded = close.test(label) && !consentContainer ? "popup:" + label : label;
      return finishIfHidden(container, recorded);
    }
    if (frameConsent) {
      const buttons = Array.from(doc.querySelectorAll("button, [role='button'], a")).filter((node) => visible(node));
      const match = (pattern) => buttons.find((node) => pattern.test(labelOf(node)));
      const button = match(reject) || match(close) || match(accept);
      if (!button) return "";
      const label = labelOf(button) || "consent";
      state.__cpConsentAttempts += 1;
      button.click();
      record(label);
      state.__cpConsentDone = true;
      return label;
    }
    return "";
  };
  if (state.__cpConsentAttempts >= 6) return "";
  if (state.__cpConsentDone) {
    const stillVisible = containersIn(document).some((container) => containerVisible(container) && container.getAttribute("data-cp-consent-dismissed") !== "1");
    if (!stillVisible) return "";
    state.__cpConsentDone = false;
  }
  const main = dismissDoc(document, false);
  if (main) return main;
  const popup = (() => {
    const dialogs = Array.from(document.querySelectorAll("[role='dialog'], [aria-modal='true'], [class*='popup' i], [class*='modal' i], [id*='popup' i], [class*='overlay' i], [class*='klaviyo' i], [id*='klaviyo' i], [class*='privy' i], [id*='privy' i], [class*='justuno' i], [class*='attentive' i], [id*='attentive' i], [class*='omnisend' i], [id*='omnisend' i], form[action*='email' i]"));
    for (const container of dialogs) {
      if (container.getAttribute && (container.getAttribute("data-cp-consent-dismissed") === "1" || container.getAttribute("data-cp-consent-tried") === "1")) continue;
      const marker = ((container.id || "") + " " + (container.className || "") + " " + ((container.getAttribute && container.getAttribute("aria-label")) || "") + " " + (container.textContent || "")).slice(0, 400);
      const emailField = container.querySelector && container.querySelector("input[type='email'], input[name*='email' i]");
      const marketing = /newsletter|signup|sign up|% off|email|klaviyo|privy|justuno|attentive|omnisend|subscribe/i.test(marker) || Boolean(emailField);
      if (consentHint.test(marker) && !marketing) continue;
      if (!containerVisible(container)) continue;
      if (/cart|bag|basket/i.test(marker) && !/explore this product|newsletter|signup|sign up/i.test(marker)) continue;
      const buttons = buttonsIn(container).filter((node) => visible(node) && !node.disabled);
      const button = buttons.find((node) => popupDismiss.test(labelOf(node))) || buttons.find((node) => close.test(labelOf(node)) || closeAria.test(node.getAttribute("aria-label") || ""));
      if (!button && !marketing) continue;
      if (container.setAttribute) {
        container.setAttribute("data-cp-consent-tried", "1");
        container.setAttribute("data-cp-consent-pending", "1");
      }
      state.__cpConsentAttempts += 1;
      if (button) {
        const label = "popup:" + (labelOf(button) || button.getAttribute("aria-label") || "Dismiss");
        button.click();
        const closed = finishIfHidden(container, label);
        if (closed) return closed;
      } else if (marketing && containerVisible(container)) {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      }
      if (!hidden(container)) {
        const fallback = buttons.find((node) => popupDismiss.test(labelOf(node))) || buttons.find((node) => close.test(labelOf(node)) || closeAria.test(node.getAttribute("aria-label") || ""));
        if (fallback && fallback !== button) fallback.click();
      }
      if (!hidden(container)) {
        const backdrop = container.parentElement && /overlay|backdrop|modal/i.test(container.parentElement.className || "") ? container.parentElement : document.querySelector("[class*='overlay' i], [class*='backdrop' i]");
        if (backdrop && backdrop !== container) backdrop.click();
        else container.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      }
      const label = button ? "popup:" + (labelOf(button) || button.getAttribute("aria-label") || "Dismiss") : "popup:Escape";
      return finishIfHidden(container, label);
    }
    return "";
  })();
  if (popup) return popup;
  for (const iframe of Array.from(document.querySelectorAll("iframe"))) {
    const hint = ((iframe.title || "") + " " + (iframe.id || "") + " " + (iframe.className || "") + " " + (iframe.getAttribute("src") || "") + " " + (iframe.getAttribute("data-testid") || "")).slice(0, 300);
    if (!consentHint.test(hint) && iframe.getAttribute("data-testid") !== "consent-frame") continue;
    let doc = null;
    try { doc = iframe.contentDocument; } catch (err) { doc = null; }
    if (!doc) continue;
    const fromFrame = dismissDoc(doc, true);
    if (fromFrame) return fromFrame;
  }
  return "";
})()`;

const CONSENT_OBSERVER = `(() => {
  const state = window;
  if (state.__cpConsentWatch) return;
  state.__cpConsentWatch = true;
  const started = Date.now();
  let timer = 0;
  let queued = 0;
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = 0;
    if (queued) clearTimeout(queued);
    queued = 0;
    if (state.__cpConsentObserver) state.__cpConsentObserver.disconnect();
  };
  const tick = () => {
    if (Date.now() - started > 8000 || state.__cpConsentAttempts >= 6) {
      stop();
      return;
    }
    ${CONSENT_DISMISS};
  };
  const observer = new MutationObserver(() => {
    if (queued) return;
    queued = setTimeout(() => {
      queued = 0;
      tick();
    }, 150);
  });
  state.__cpConsentObserver = observer;
  const start = () => {
    try {
      observer.observe(document.documentElement || document, { childList: true, subtree: true });
    } catch (err) {}
    tick();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
  timer = setInterval(tick, 500);
  setTimeout(stop, 8000);
})();`;

function cleanLabel(label: string): string {
  return label.replace(/\s+/g, " ").trim();
}

function looksLikeRegexSource(label: string): boolean {
  return /reject optional\|reject all|accept all\|accept|\^\(close|\\s\+/i.test(label);
}

function rememberDismissal(page: Page, label: string): void {
  const clean = cleanLabel(label);
  if (!clean || looksLikeRegexSource(clean)) return;
  const seen = reportedDismissals.get(page) ?? new Set<string>();
  if (seen.has(clean)) return;
  const list = dismissalLog.get(page) ?? [];
  if (list.includes(clean)) return;
  if ((scanDismissals.get(page) ?? 0) >= 8) return;
  seen.add(clean);
  reportedDismissals.set(page, seen);
  list.push(clean);
  dismissalLog.set(page, list);
  scanDismissals.set(page, (scanDismissals.get(page) ?? 0) + 1);
}

export async function takeConsentDismissals(page: Page): Promise<string[]> {
  const list = [...(dismissalLog.get(page) ?? [])];
  dismissalLog.set(page, []);
  if (page.isClosed()) return list;
  const fromPage = await page.mainFrame()
    .evaluate(() => {
      const state = window as unknown as { __cpConsentDismissals?: string[] };
      const found = state.__cpConsentDismissals ?? [];
      state.__cpConsentDismissals = [];
      return found;
    })
    .catch(() => [] as string[]);
  const seen = reportedDismissals.get(page) ?? new Set<string>();
  for (const label of fromPage) {
    const clean = cleanLabel(label);
    if (!clean || looksLikeRegexSource(clean) || list.includes(clean) || seen.has(clean)) continue;
    seen.add(clean);
    list.push(clean);
  }
  reportedDismissals.set(page, seen);
  return list;
}

const observerInstalled = new WeakSet<Page>();

export async function installConsentObserver(page: Page): Promise<void> {
  if (!observerInstalled.has(page)) {
    observerInstalled.add(page);
    await page.exposeFunction("__cpRecordConsent", (label: string) => {
      rememberDismissal(page, String(label || ""));
    });
  }
  if (page.isClosed()) return;
  await page.mainFrame().evaluate(CONSENT_OBSERVER).catch(() => undefined);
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

export async function dismissConsent(page: Page): Promise<string | undefined> {
  return withDismissalLock(page, async () => {
    if (page.isClosed()) return undefined;
    if ((scanDismissals.get(page) ?? 0) >= 8) return undefined;
    let label = String((await page.mainFrame().evaluate(CONSENT_DISMISS).catch(() => "")) || "");
    if (!label) {
      const pending = await page.mainFrame().evaluate(() => Boolean((window as unknown as { __cpConsentPending?: unknown }).__cpConsentPending)).catch(() => false);
      if (pending) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        label = String((await page.mainFrame().evaluate(CONSENT_DISMISS).catch(() => "")) || "");
      }
    }
    if (!label) return undefined;
    const stillOpen = await page
      .evaluate(() => {
        const pending = document.querySelector("[data-cp-consent-pending='1']");
        if (!pending) return false;
        const rect = pending.getBoundingClientRect();
        const style = getComputedStyle(pending);
        return rect.width >= 2 && rect.height >= 2 && style.display !== "none" && style.visibility !== "hidden";
      })
      .catch(() => false);
    if (stillOpen) return undefined;
    rememberDismissal(page, label);
    return label;
  });
}

export async function startConsentWatcher(page: Page): Promise<() => void> {
  const install = (frame: Frame) => {
    if (frame !== page.mainFrame()) return;
    void frame.evaluate(CONSENT_OBSERVER).catch(() => undefined);
  };
  await installConsentObserver(page);
  page.on("framenavigated", install);
  return () => {
    page.off("framenavigated", install);
  };
}

export async function consentBannerVisible(page: Page): Promise<boolean> {
  if (page.isClosed()) return false;
  return page
    .evaluate(() => {
      const hint = /cookie|consent|privacy|onetrust|cookiebot|didomi|truste|shopify-pc/i;
      const nodes = Array.from(
        document.querySelectorAll(
          "[data-testid='consent-banner'], [id*='cookie' i], [class*='cookie' i], [id*='consent' i], [class*='consent' i], [id*='onetrust' i], [class*='onetrust' i], #shopify-pc__banner, [role='dialog'], [aria-modal='true']",
        ),
      );
      return nodes.some((node) => {
        const el = node as HTMLElement;
        const rect = el.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) return false;
        const marker = `${el.id} ${el.className} ${el.getAttribute("aria-label") ?? ""} ${el.textContent ?? ""}`;
        if (el.matches("[role='dialog'], [aria-modal='true']") && !hint.test(marker) && !el.matches("[data-testid='consent-banner']")) return false;
        return true;
      });
    })
    .catch(() => false);
}

export function isScannerInjectedError(text: string): boolean {
  return /Blocked script execution in ['"]about:blank|__cpRecordConsent|__cpConsent/i.test(text);
}
