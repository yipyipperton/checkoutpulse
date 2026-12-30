import type { Browser, BrowserContext, Page } from "playwright-core";
import { botProtectionMessage, detectCaptcha, rememberMainDocumentStatus } from "../safety/captcha.js";
import { parseRobots, pathAllowed } from "../safety/robots.js";
import { assertPublicScanUrl, fetchPublic } from "../safety/ssrf.js";
import { VERSION } from "../version.js";
import {
  addLooksLoading,
  cartHasVisibleEvidence,
  clickAddToCart,
  checkoutLooksReached,
  closeCartDrawer,
  gotoWithAbortRetry,
  openCart,
  openCheckout,
  cartPageLooksEmpty,
  pdpDomReady,
  pdpLooksPurchasable,
  productPageReached,
  recalledCartEvidence,
  selectVariant,
  shopifyCartItemCount,
  shopifyUiAddToCartReady,
  variantLooksSelected,
  watchCartAddResponses,
} from "./actions.js";
import { AbortLog, isFailedToLoadResource } from "./abort-log.js";
import { classifyStepError, inconclusiveMessage, plainStepError } from "./classify.js";
import { dismissConsent, isScannerInjectedError, startConsentWatcher, takeConsentDismissals } from "./consent.js";
import { confirmShopifyCartJs, detectPlatform, findAlternativeProductUrl, findProductUrl, listProductCandidates } from "./detect.js";
import { attachSsrfGuard, assertPageUrlSafe } from "./guard.js";
import {
  blockedIssue,
  consentIssue,
  dedupeIssues,
  inconclusiveIssue,
  inspectVisitedPage,
  networkIssues,
  resetScanIssues,
  robotsStopIssue,
} from "./inspect.js";
import { closeScanBrowser, launchScanBrowser } from "./launch.js";
import {
  ROBOTS_CART_STOP_MESSAGE,
  ROBOTS_CHECKOUT_STOP_MESSAGE,
  SCAN_MAX_PAGES,
  SCAN_DESKTOP_SHARE,
  SCAN_NAV_TIMEOUT_MS,
  SCAN_ROBOTS_POLICY,
  SCAN_SLOW_PAGE_MS,
  SCAN_STEP_TIMEOUT_MS,
  SCAN_TOTAL_BUDGET_MS,
  SCAN_USER_AGENT,
} from "./ua.js";
import {
  SCAN_STEP_LABELS,
  type QuickScanReport,
  type ScanPlatform,
  type ScanStatus,
  type ScanStep,
  type ScanStepId,
  type ScanStepStatus,
  type ScanViewport,
  type ScanViewportResult,
} from "./types.js";

export interface QuickScanOptions {
  url: string;
  allowLoopback?: boolean;
  viewports?: ScanViewport[];
  totalBudgetMs?: number;
  robotsPolicy?: typeof SCAN_ROBOTS_POLICY;
}

interface Capture {
  consoleErrors: string[];
  httpErrors: string[];
  failedRequests: string[];
}

function attachCapture(page: Page, abortLog: AbortLog): Capture {
  const capture: Capture = { consoleErrors: [], httpErrors: [], failedRequests: [] };
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    if (isFailedToLoadResource(text)) return;
    if (isScannerInjectedError(text)) return;
    const location = msg.location().url;
    if (location && abortLog.has(location)) return;
    capture.consoleErrors.push(location ? `${text} (${location})` : text);
  });
  page.on("pageerror", (err) => {
    const text = err.stack ? `${err.message}\n${err.stack}` : err.message;
    if (isScannerInjectedError(text)) return;
    capture.consoleErrors.push(text);
  });
  page.on("requestfailed", (req) => {
    if (abortLog.has(req.url())) return;
    const errorText = req.failure()?.errorText ?? "failed";
    if (errorText === "net::ERR_ABORTED") return;
    capture.failedRequests.push(`${req.method()} ${req.url()} ${errorText}`);
  });
  page.on("response", (res) => {
    if (res.request().isNavigationRequest() && res.frame() === page.mainFrame()) {
      rememberMainDocumentStatus(page, res.status());
    }
    if (res.status() >= 400) capture.httpErrors.push(`${res.status()} ${res.request().method()} ${res.url()}`);
  });
  return capture;
}

function sliceCapture(capture: Capture, marks: { c: number; h: number; f: number }): Capture {
  return {
    consoleErrors: capture.consoleErrors.slice(marks.c),
    httpErrors: capture.httpErrors.slice(marks.h),
    failedRequests: capture.failedRequests.slice(marks.f),
  };
}

async function withTimeout<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const abort = new AbortController();
  const onAbort = () => abort.abort();
  try {
    if (signal?.aborted) return undefined;
    signal?.addEventListener("abort", onAbort, { once: true });
    return await Promise.race([
      promise.catch(() => undefined),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), Math.max(0, ms));
        abort.signal.addEventListener("abort", () => resolve(undefined), { once: true });
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

async function raceDeadline<T>(work: Promise<T>, ms: number, signal: AbortSignal, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    void work.catch(() => undefined);
    return await Promise.race([
      work,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), Math.max(0, ms));
      }),
      new Promise<T>((_, reject) => {
        if (signal.aborted) {
          reject(new Error(inconclusiveMessage("Scan ran out of time before this step.")));
          return;
        }
        signal.addEventListener("abort", () => reject(new Error(inconclusiveMessage("Scan ran out of time before this step."))), {
          once: true,
        });
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function screenshotJpeg(
  page: Page,
  timings?: { screenshotMs: number },
  signal?: AbortSignal,
  debug?: string[],
  label = "screenshot",
): Promise<string | undefined> {
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (page.isClosed()) {
      debug?.push(`${label}: page was closed`);
      return undefined;
    }
    const viewport = page.viewportSize() ?? { width: 1280, height: 800 };
    let failure = "";
    const shot = page
      .screenshot({
        type: "jpeg",
        quality: 22,
        fullPage: false,
        animations: "disabled",
        timeout: 2500,
        clip: { x: 0, y: 0, width: viewport.width, height: viewport.height },
      })
      .catch((err) => {
        failure = err instanceof Error ? err.message : String(err);
        return undefined;
      });
    const buf = await Promise.race([
      shot,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => {
          failure = failure || "screenshot timed out";
          resolve(undefined);
        }, 2800);
        signal?.addEventListener("abort", () => {
          failure = failure || "scan aborted before the screenshot finished";
          resolve(undefined);
        }, { once: true });
      }),
    ]);
    if (!buf) {
      debug?.push(`${label}: ${failure || "screenshot returned no image"}`);
      return undefined;
    }
    return `data:image/jpeg;base64,${buf.toString("base64")}`;
  } catch (err) {
    debug?.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
    return undefined;
  } finally {
    if (timer) clearTimeout(timer);
    if (timings) timings.screenshotMs += Date.now() - started;
  }
}

export async function pageLooksUsable(page: Page): Promise<boolean> {
  return page
    .evaluate(() => {
      if (document.readyState === "loading") return false;
      const body = document.body;
      if (!body) return false;
      const text = (body.innerText || "").replace(/\s+/g, " ").trim();
      if (/verifying your browser|verifying your connection|security checkpoint|just a moment|attention required|access denied|challenge-platform/i.test(`${document.title} ${text}`)) {
        return false;
      }
      const links = body.querySelectorAll("a[href]").length;
      return text.length >= 40 || links > 0;
    })
    .catch(() => false);
}

async function gotoUsable(page: Page, url: string, timeoutMs: number): Promise<boolean> {
  try {
    await gotoWithAbortRetry(page, url, timeoutMs);
    return false;
  } catch (err) {
    if (await pageLooksUsable(page)) return true;
    throw err;
  }
}

function uniqueNotes(notes: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const note of notes) {
    if (seen.has(note)) continue;
    seen.add(note);
    unique.push(note);
  }
  return unique;
}

function earlierProblem(steps: ScanStep[], ids: ScanStepId[]): boolean {
  return steps.some((step) => ids.includes(step.id) && ["failed", "inconclusive", "blocked"].includes(step.status));
}

function stepProgress(steps: ScanStep[]): number {
  const order: ScanStepId[] = ["open_store", "find_product", "select_variant", "add_to_cart", "open_cart", "open_checkout"];
  let best = -1;
  for (const step of steps) {
    if (step.status === "skipped") continue;
    const index = order.indexOf(step.id);
    if (index > best) best = index;
  }
  return best;
}

function storeProtectionBlocked(step: ScanStep): boolean {
  return step.status === "blocked" && /store protection|bot protection|captcha|verifying your connection|verifying your browser|blocks automated visitors|security checkpoint/i.test(step.error ?? "");
}

function noteForSteps(steps: ScanStep[], checkoutReached: boolean): string {
  if (steps.some(storeProtectionBlocked)) return "This store blocks automated visitors.";
  const checkout = [...steps].reverse().find((step) => step.id === "open_checkout" && step.status !== "skipped");
  const cart = [...steps].reverse().find((step) => step.id === "open_cart" && step.status !== "skipped");
  const variant = steps.find((step) => step.id === "select_variant" && (step.status === "failed" || step.status === "inconclusive"));
  const add = steps.find((step) => step.id === "add_to_cart" && (step.status === "failed" || step.status === "inconclusive"));
  if (variant) return variant.status === "failed" ? "Problem found at selecting a variant." : "The variant step did not finish.";
  if (add && !checkout) return "Problem found at add-to-cart.";
  if (checkoutReached || checkout?.status === "passed") return "Reached checkout page, stopped before submit.";
  if (checkout?.status === "stopped") {
    return earlierProblem(steps, ["open_store", "find_product", "select_variant", "add_to_cart", "open_cart"])
      ? "Stopped at checkout per robots.txt. An earlier step did not finish."
      : ROBOTS_CHECKOUT_STOP_MESSAGE;
  }
  if (checkout?.status === "inconclusive") return "The checkout step did not finish.";
  if (cart?.status === "inconclusive") return "The cart step did not finish.";
  if (cart?.status === "stopped") {
    return earlierProblem(steps, ["open_store", "find_product", "select_variant", "add_to_cart"])
      ? "Stopped at the cart per robots.txt. An earlier step did not finish."
      : ROBOTS_CART_STOP_MESSAGE;
  }
  const failed = steps.find((step) => step.status === "failed");
  if (failed) return `Problem found at ${failed.name.toLowerCase()}.`;
  return "The scan did not reach checkout.";
}

export function scanOutcomeNote(input: {
  steps: ScanStep[];
  checkoutReached: boolean;
  viewports?: ScanViewportResult[];
}): string {
  const viewports = (input.viewports ?? []).filter((viewport) => !viewport.skipped && viewport.steps.length > 0);
  if (viewports.some((viewport) => viewport.steps.some(storeProtectionBlocked))) {
    return "This store blocks automated visitors.";
  }
  if (viewports.length > 0) {
    const unfinished = viewports.filter((viewport) =>
      viewport.steps.some((step) => step.status === "failed" || step.status === "inconclusive" || step.status === "blocked"),
    );
    const pool = unfinished.length > 0 ? unfinished : viewports;
    const ranked = [...pool].sort((a, b) => {
      if (unfinished.length > 0) return stepProgress(a.steps) - stepProgress(b.steps);
      if (a.checkoutReached !== b.checkoutReached) return a.checkoutReached ? -1 : 1;
      return stepProgress(b.steps) - stepProgress(a.steps);
    });
    return noteForSteps(ranked[0]!.steps, ranked[0]!.checkoutReached);
  }
  return noteForSteps(input.steps, input.checkoutReached);
}

type RobotsRules = ReturnType<typeof parseRobots> | null;

async function loadRobots(
  origin: string,
  allowLoopback: boolean,
  cache: Map<string, RobotsRules>,
  timings?: { robotsMs: number },
): Promise<RobotsRules> {
  if (cache.has(origin)) return cache.get(origin) ?? null;
  const started = Date.now();
  try {
    const res = await fetchPublic(
      new URL("/robots.txt", origin).toString(),
      { headers: { "user-agent": SCAN_USER_AGENT } },
      { allowLoopback },
    );
    if (!res.ok) {
      cache.set(origin, null);
      return null;
    }
    const parsed = parseRobots(await res.text(), "checkoutpulse");
    cache.set(origin, parsed);
    return parsed;
  } catch {
    cache.set(origin, null);
    return null;
  } finally {
    if (timings) timings.robotsMs += Date.now() - started;
  }
}

async function robotsAllows(
  pageUrl: string,
  allowLoopback: boolean,
  cache: Map<string, RobotsRules>,
  policy: typeof SCAN_ROBOTS_POLICY = SCAN_ROBOTS_POLICY,
  timings?: { robotsMs: number },
): Promise<boolean> {
  if (policy !== "honor") return true;
  const url = new URL(pageUrl);
  const parsed = await loadRobots(url.origin, allowLoopback, cache, timings);
  if (!parsed) return true;
  return pathAllowed(url.pathname || "/", parsed.rules);
}

function viewportStatus(steps: ScanStep[]): ScanStatus {
  if (steps.some((s) => s.status === "blocked")) return "blocked";
  if (steps.some((s) => s.status === "failed")) return steps.some((s) => s.status === "passed") ? "partial" : "failed";
  if (steps.some((s) => s.status === "stopped")) return "stopped";
  if (steps.some((s) => s.status === "inconclusive")) return "inconclusive";
  return "passed";
}

function stepTimeout(id: ScanStepId, viewport: ScanViewport, remainingMs = SCAN_TOTAL_BUDGET_MS): number {
  let base = SCAN_STEP_TIMEOUT_MS;
  if (id === "open_store" || id === "find_product") base = SCAN_NAV_TIMEOUT_MS + 3_000;
  else if (id === "open_cart") base = 14_000;
  else if (id === "add_to_cart") base = 16_000;
  else if (id === "select_variant") base = viewport === "mobile" ? 12_000 : 10_000;
  const remaining = Math.max(0, remainingMs);
  if (id === "select_variant" && remaining > base + 16_000) return Math.min(base + 4_000, remaining - 6_000);
  return Math.max(500, Math.min(base, remaining));
}

async function runViewport(
  browser: Browser,
  target: URL,
  viewport: ScanViewport,
  allowLoopback: boolean,
  deadline: number,
  robotsCache: Map<string, RobotsRules>,
  pagesVisited: { count: number },
  platformRef: { value: ScanPlatform },
  robotsPolicy: typeof SCAN_ROBOTS_POLICY,
  light: boolean,
  notes: string[],
  signal: AbortSignal,
  contexts: BrowserContext[],
  productUrlRef: { value?: string },
  timings: { screenshotMs: number; inspectMs: number; robotsMs: number },
  debug: string[],
  stepLimit?: ScanStepId[],
): Promise<ScanViewportResult> {
  const size = viewport === "mobile" ? { width: 390, height: 844 } : { width: 1280, height: 800 };
  const context = await browser.newContext({
    viewport: size,
    userAgent: SCAN_USER_AGENT,
    acceptDownloads: false,
  });
  await context.clearCookies().catch(() => undefined);
  contexts.push(context);
  const abortLog = new AbortLog();
  await attachSsrfGuard(context, allowLoopback, target.hostname, abortLog);
  const page = await context.newPage();
  const capture = attachCapture(page, abortLog);
  watchCartAddResponses(page);
  const steps: ScanStep[] = [];
  const issues: ScanViewportResult["issues"] = [];
  let checkoutReached = false;
  let halted = false;
  const flushConsent = async () => {
    for (const dismissed of await takeConsentDismissals(page)) {
      if (dismissed.startsWith("popup:")) {
        issues.push(consentIssue(`Closed a non-consent popup (${dismissed.slice("popup:".length)}).`, viewport));
      } else {
        issues.push(consentIssue(`Dismissed a cookie or consent banner (${dismissed}).`, viewport));
      }
    }
  };
  const recordConsent = async () => {
    await withTimeout(dismissConsent(page), 2500, signal);
    await withTimeout(flushConsent(), 1000, signal);
  };
  const stopConsentWatcher = await startConsentWatcher(page);

  const runStep = async (id: ScanStepId, action: () => Promise<void>) => {
    if (stepLimit && !stepLimit.includes(id)) {
      steps.push({
        id,
        name: SCAN_STEP_LABELS[id],
        status: "skipped",
        durationMs: 0,
        consoleErrors: [],
        httpErrors: [],
        failedRequests: [],
      });
      return;
    }
    if (halted) {
      steps.push({
        id,
        name: SCAN_STEP_LABELS[id],
        status: "skipped",
        durationMs: 0,
        consoleErrors: [],
        httpErrors: [],
        failedRequests: [],
      });
      return;
    }
    if (signal.aborted || Date.now() > deadline) {
      halted = true;
      const error = inconclusiveMessage("This step never started because the scan ran out of time.");
      steps.push({
        id,
        name: SCAN_STEP_LABELS[id],
        status: "inconclusive",
        durationMs: 0,
        error,
        consoleErrors: [],
        httpErrors: [],
        failedRequests: [],
      });
      issues.push(inconclusiveIssue(error, id, viewport));
      return;
    }

    const started = Date.now();
    const marks = { c: capture.consoleErrors.length, h: capture.httpErrors.length, f: capture.failedRequests.length };
    let status: ScanStepStatus = "passed";
    let error: string | undefined;
    const timeoutMs = stepTimeout(id, viewport, deadline - Date.now());
    try {
      await raceDeadline(
        (async () => {
          await recordConsent();
          const captcha = await withTimeout(detectCaptcha(page), 1500, signal);
          if (captcha) {
            throw Object.assign(new Error(botProtectionMessage()), { blocked: true });
          }
          await action();
          await recordConsent();
          await withTimeout(assertPageUrlSafe(page, allowLoopback), 1500, signal);
          const captchaAfter = await withTimeout(detectCaptcha(page), 1500, signal);
          if (captchaAfter) {
            throw Object.assign(new Error(botProtectionMessage()), { blocked: true });
          }
        })(),
        timeoutMs,
        signal,
        inconclusiveMessage(`Step timed out after ${timeoutMs} ms.`),
      );
    } catch (err) {
      const captcha = await withTimeout(detectCaptcha(page), 800, signal);
      if (captcha) {
        error = botProtectionMessage();
        status = "blocked";
      } else {
        error = plainStepError(err instanceof Error ? err.message : String(err));
        if (err && typeof err === "object" && "blocked" in err) status = "blocked";
        else if (err && typeof err === "object" && "stopped" in err) status = "stopped";
        else status = classifyStepError(error);
      }
      const timedOut = /timed out|ran out of time/i.test(error ?? "");
      if (
        timedOut &&
        !signal.aborted &&
        (id === "open_store" || id === "find_product") &&
        !(await withTimeout(detectCaptcha(page), 500, signal)) &&
        (await withTimeout(pageLooksUsable(page), 500, signal)) &&
        (id !== "find_product" || (await withTimeout(pdpDomReady(page), 1500, signal)))
      ) {
        status = "passed";
        error = undefined;
      } else if (
        timedOut &&
        id === "add_to_cart" &&
        (await withTimeout(addLooksLoading(page), 400, signal)) &&
        !((recalledCartEvidence(page) ?? 0) > 0) &&
        !(await withTimeout(cartHasVisibleEvidence(page), 500, signal))
      ) {
        status = "failed";
        error = "Add to cart stayed in a loading state and the cart stayed empty.";
        halted = true;
      } else if (
        timedOut &&
        !signal.aborted &&
        id === "select_variant" &&
        (await withTimeout(productPageReached(page), 1500, signal)) &&
        (await withTimeout(variantLooksSelected(page), 1500, signal))
      ) {
        status = "passed";
        error = undefined;
      } else if (
        status !== "blocked" &&
        status !== "stopped" &&
        (id === "add_to_cart" || id === "open_cart") &&
        !(await withTimeout(detectCaptcha(page), 500, signal)) &&
        !(await withTimeout(cartPageLooksEmpty(page), 500, signal)) &&
        ((recalledCartEvidence(page) ?? 0) > 0 || (await withTimeout(cartHasVisibleEvidence(page), 800, signal)))
      ) {
        status = "passed";
        error = undefined;
      } else if (status === "blocked" || status === "stopped" || status === "failed") {
        halted = true;
      } else if (id === "add_to_cart" || id === "select_variant") {
        halted = true;
      } else if (signal.aborted || Date.now() > deadline || !(await withTimeout(pageLooksUsable(page), 500, signal)) || id === "open_store") {
        halted = true;
      }
    }

    await recordConsent();
    if (id === "open_store" || id === "find_product") {
      await page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
      const loaded = await page.evaluate(() => document.readyState === "complete").catch(() => false);
      if (!loaded) await page.waitForLoadState("load", { timeout: 1500 }).catch(() => undefined);
      await page
        .evaluate(
          () =>
            Promise.race([
              Promise.all(
                Array.from(document.images)
                  .slice(0, 6)
                  .filter((img) => !img.complete)
                  .map(
                    (img) =>
                      new Promise<void>((resolve) => {
                        img.addEventListener("load", () => resolve(), { once: true });
                        img.addEventListener("error", () => resolve(), { once: true });
                      }),
                  ),
              ),
              new Promise<void>((resolve) => setTimeout(resolve, 400)),
            ]),
        )
        .catch(() => undefined);
    }
    if (id === "select_variant" || id === "find_product") {
      const productControl = page
        .locator(
          "form[data-testid='product-form'] [data-testid='variant-select'], form#product-form select, form[action*='/cart/add'] select, [data-testid^='pdp-size-'], fieldset.size-options, fieldset[aria-label*='size' i], [data-testid='pdp-addToBag-submit'], [data-testid='add-to-cart'], form[data-testid='product-form']",
        )
        .first();
      if (await productControl.isVisible().catch(() => false)) {
        await productControl.scrollIntoViewIfNeeded({ timeout: 800 }).catch(() => undefined);
      } else {
        await page.locator("h1").first().scrollIntoViewIfNeeded({ timeout: 800 }).catch(() => undefined);
      }
    }
    if (id === "open_cart") {
      const cartView = page.locator("[data-testid='cart-line'], [data-testid='cart-root'], .cart-item, .line-item, [data-cart-drawer], .cart-drawer, [data-testid='bag-drawer']").first();
      if (await cartView.isVisible().catch(() => false)) {
        await cartView.scrollIntoViewIfNeeded({ timeout: 800 }).catch(() => undefined);
      }
    }
    await page.waitForLoadState("domcontentloaded", { timeout: 800 }).catch(() => undefined);
    const shotPromise = screenshotJpeg(page, timings, signal, debug, `${viewport} ${id}`);
    const sliced = sliceCapture(capture, marks);
    const durationMs = Date.now() - started;
    let screenshot = await shotPromise;
    if (!screenshot && !signal.aborted && !(debug ?? []).some((entry) => entry.startsWith(`${viewport} ${id}:`) && /timed out/i.test(entry))) {
      await page.waitForLoadState("domcontentloaded", { timeout: 400 }).catch(() => undefined);
      screenshot = await screenshotJpeg(page, timings, signal, debug, `${viewport} ${id} retry`);
    }
    const step: ScanStep = {
      id,
      name: SCAN_STEP_LABELS[id],
      status,
      durationMs,
      url: page.url(),
      error,
      screenshotJpeg: screenshot,
      consoleErrors: sliced.consoleErrors,
      httpErrors: sliced.httpErrors,
      failedRequests: sliced.failedRequests,
    };
    steps.push(step);
    issues.push(
      ...networkIssues(
        id,
        viewport,
        sliced.consoleErrors,
        sliced.httpErrors,
        sliced.failedRequests,
        durationMs,
        SCAN_SLOW_PAGE_MS,
        target.hostname,
        abortLog,
        status === "passed",
      ),
    );
    if (status === "passed" && !light) {
      const inspectStarted = Date.now();
      issues.push(...((await withTimeout(inspectVisitedPage(page, id, viewport, allowLoopback, abortLog, target.hostname, { checkLinks: id === "open_store" }), 800, signal)) ?? []));
      timings.inspectMs += Date.now() - inspectStarted;
    }
    if (status === "blocked") {
      issues.push(blockedIssue(error ?? botProtectionMessage(), viewport));
    }
    if (status === "stopped") {
      issues.push(robotsStopIssue(error ?? ROBOTS_CART_STOP_MESSAGE, viewport));
    }
    if (status === "inconclusive") {
      issues.push(inconclusiveIssue(error ?? inconclusiveMessage("The step did not finish."), id, viewport));
    }
  };

  await runStep("open_store", async () => {
    if (pagesVisited.count >= SCAN_MAX_PAGES) throw new Error(inconclusiveMessage("Page visit cap reached."));
    const allowed = await robotsAllows(target.toString(), allowLoopback, robotsCache, robotsPolicy, timings);
    if (!allowed) throw Object.assign(new Error(`robots.txt disallows ${target.pathname || "/"}.`), { blocked: true });
    await gotoUsable(page, target.toString(), SCAN_NAV_TIMEOUT_MS);
    pagesVisited.count += 1;
    platformRef.value = await detectPlatform(page, target);
    const cartJsUrl = new URL("/cart.js", target.origin).toString();
    if (platformRef.value === "shopify" && (await robotsAllows(cartJsUrl, allowLoopback, robotsCache, robotsPolicy, timings))) {
      platformRef.value = await confirmShopifyCartJs(page, platformRef.value);
    }
    await recordConsent();
  });

  await runStep("find_product", async () => {
    const rankStarted = Date.now();
    const linkFallback = async () => {
      const hrefs = await page
        .evaluate(() =>
          Array.from(document.querySelectorAll("a[href]"))
            .map((anchor) => (anchor as HTMLAnchorElement).href)
            .filter((href) => /\/products\/|\/product\//i.test(href)),
        )
        .catch(() => [] as string[]);
      return hrefs.slice(0, 3);
    };
    const ranked =
      viewport === "mobile" && productUrlRef.value
        ? [productUrlRef.value]
        : await Promise.race([
            listProductCandidates(page, target, platformRef.value, allowLoopback),
            new Promise<string[]>((resolve) => {
              setTimeout(() => {
                void linkFallback().then(resolve);
              }, 2500);
            }),
          ]);
    debug.push(`${viewport} find_product ranking ${Date.now() - rankStarted} ms, ${ranked.length} candidate(s)`);
    const currentProduct = /\/products\/|\/product\//i.test(page.url()) && (await pdpDomReady(page)) ? [page.url()] : [];
    const candidates = ranked.length > 0 ? ranked : currentProduct;
    if (candidates.length === 0) throw new Error(inconclusiveMessage("Could not find a product link on this store."));
    let lastReason = "A product page was not reached.";
    for (const productUrl of candidates.slice(0, 3)) {
      try {
        const next = new URL(productUrl);
        if (!(await robotsAllows(next.toString(), allowLoopback, robotsCache, robotsPolicy, timings))) {
          throw Object.assign(new Error(`robots.txt disallows ${next.pathname}.`), { blocked: true });
        }
        const currentPath = new URL(page.url()).pathname.replace(/\/$/, "");
        const nextPath = next.pathname.replace(/\/$/, "");
        if (currentPath !== nextPath) {
          if (pagesVisited.count >= SCAN_MAX_PAGES) throw new Error(inconclusiveMessage("Page visit cap reached."));
          const navStarted = Date.now();
          await gotoUsable(page, productUrl, Math.min(SCAN_NAV_TIMEOUT_MS, 8_000));
          pagesVisited.count += 1;
          debug.push(`${viewport} find_product navigation ${Date.now() - navStarted} ms`);
        } else {
          debug.push(`${viewport} find_product reused the loaded page`);
        }
        const verifyStarted = Date.now();
        const readyDeadline = Date.now() + 2500;
        while (Date.now() < readyDeadline && !(await pdpDomReady(page))) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const purchasable = await pdpLooksPurchasable(page);
        debug.push(`${viewport} find_product verify ${Date.now() - verifyStarted} ms`);
        const unavailable = /no longer available|sold out|HTTP 404|HTTP 410|not found|could not be checked/i.test(purchasable.reason ?? "");
        if ((await pdpDomReady(page)) && (purchasable.ok || !unavailable)) {
          productUrlRef.value = page.url();
          await recordConsent();
          return;
        }
        lastReason = purchasable.reason ?? "A product page was not reached.";
      } catch (err) {
        if (err && typeof err === "object" && "blocked" in err) throw err;
        lastReason = err instanceof Error ? err.message : String(err);
      }
    }
    throw new Error(lastReason);
  });

  await runStep("select_variant", async () => {
    await recordConsent();
    try {
      await selectVariant(page, platformRef.value);
    } catch (err) {
      if (platformRef.value !== "shopify") throw err;
      const alternative = await findAlternativeProductUrl(target, page.url(), allowLoopback);
      if (!alternative) throw err;
      await gotoUsable(page, alternative, SCAN_NAV_TIMEOUT_MS);
      pagesVisited.count += 1;
      productUrlRef.value = page.url();
      await recordConsent();
      await selectVariant(page, platformRef.value);
    }
  });

  await runStep("add_to_cart", async () => {
    if (platformRef.value === "shopify") {
      const ready = await shopifyUiAddToCartReady(page);
      if (!ready) throw new Error(inconclusiveMessage("Could not find an add-to-cart control."));
    }
    await clickAddToCart(page, platformRef.value);
  });

  await runStep("open_cart", async () => {
    const cartPageUrl = new URL(platformRef.value === "woocommerce" ? "/cart/" : "/cart", target.origin).toString();
    const cartJsUrl = new URL("/cart.js", target.origin).toString();
    const cartPageAllowed =
      (await robotsAllows(cartPageUrl, allowLoopback, robotsCache, robotsPolicy, timings)) ||
      (await robotsAllows(new URL("/cart", target.origin).toString(), allowLoopback, robotsCache, robotsPolicy, timings));
    const cartJsAllowed = await robotsAllows(cartJsUrl, allowLoopback, robotsCache, robotsPolicy, timings);

    if (!cartPageAllowed) {
      const earlierFailed = steps.some(
        (step) =>
          ["open_store", "find_product", "select_variant", "add_to_cart"].includes(step.id) &&
          step.status !== "passed" &&
          step.status !== "skipped",
      );
      const stopMessage = earlierFailed
        ? "Stopped at the cart per robots.txt. An earlier step did not finish."
        : ROBOTS_CART_STOP_MESSAGE;
      if (platformRef.value === "shopify" && cartJsAllowed) {
        const count = await shopifyCartItemCount(page, target.origin);
        notes.push(
          count && count > 0
            ? `Cart was confirmed with /cart.js (${count} item(s)) because robots.txt disallows the cart page.`
            : "robots.txt disallows the cart page. /cart.js did not confirm items, so the scan relied on the product-page cart signal.",
        );
      } else {
        const drawer = (await cartHasVisibleEvidence(page)) || ((recalledCartEvidence(page) ?? 0) > 0);
        notes.push(
          drawer
            ? "Cart was confirmed from the cart drawer because robots.txt disallows the cart page."
            : "robots.txt disallows the cart page. The scan relied on the product-page cart count because the cart drawer was not visible.",
        );
      }
      throw Object.assign(new Error(stopMessage), { stopped: true });
    }
    if (pagesVisited.count >= SCAN_MAX_PAGES) throw new Error(inconclusiveMessage("Page visit cap reached."));
    await closeCartDrawer(page);
    await openCart(page, target.origin, platformRef.value, {
      cartJsAllowed: platformRef.value === "shopify" && cartJsAllowed,
      cartPageAllowed,
      priorCount: recalledCartEvidence(page),
    });
    pagesVisited.count += 1;
  });

  const cartStep = steps.find((step) => step.id === "open_cart");
  if (cartStep && !cartStep.screenshotJpeg && cartStep.status !== "skipped") {
    cartStep.screenshotJpeg = await screenshotJpeg(page, timings, signal, debug, `${viewport} open_cart retry`);
  }

  await runStep("open_checkout", async () => {
    const checkoutUrl = new URL("/checkout", target.origin).toString();
    if (!(await robotsAllows(checkoutUrl, allowLoopback, robotsCache, robotsPolicy, timings))) {
      const earlierFailed = steps.some(
        (step) => step.id !== "open_checkout" && step.status !== "passed" && step.status !== "skipped" && step.status !== "stopped",
      );
      const stopMessage = earlierFailed
        ? "Stopped at checkout per robots.txt. An earlier step did not finish."
        : ROBOTS_CHECKOUT_STOP_MESSAGE;
      throw Object.assign(new Error(stopMessage), { stopped: true });
    }
    if (pagesVisited.count >= SCAN_MAX_PAGES) throw new Error(inconclusiveMessage("Page visit cap reached."));
    await closeCartDrawer(page);
    await openCheckout(page, target.origin, platformRef.value);
    pagesVisited.count += 1;
    checkoutReached = await checkoutLooksReached(page);
    if (!checkoutReached) throw new Error("Checkout was not reachable.");
    const submitted = /confirmation|thank.?you|order-received/i.test(page.url());
    if (submitted) throw new Error("The scan stopped because a confirmation page appeared unexpectedly.");
  });

  stopConsentWatcher();
  await flushConsent();
  await context.close().catch(() => undefined);

  return {
    viewport,
    width: size.width,
    height: size.height,
    status: viewportStatus(steps),
    steps,
    issues,
    checkoutReached,
  };
}

function unfinishedViewport(viewport: ScanViewport, reason: string): ScanViewportResult {
  const size = viewport === "mobile" ? { width: 390, height: 844 } : { width: 1280, height: 800 };
  return {
    viewport,
    width: size.width,
    height: size.height,
    status: "inconclusive",
    steps: [],
    issues: [inconclusiveIssue(reason, "open_store", viewport)],
    checkoutReached: false,
  };
}

export async function runQuickScan(options: QuickScanOptions): Promise<QuickScanReport> {
  resetScanIssues();
  const started = Date.now();
  const allowLoopback = Boolean(options.allowLoopback);
  const robotsPolicy = options.robotsPolicy ?? SCAN_ROBOTS_POLICY;
  const target = await assertPublicScanUrl(options.url, { allowLoopback });
  const notes: string[] = [
    "Public quick scan stops on the checkout page. It does not type personal data, submit forms, or place orders.",
  ];

  const timings = { launchMs: 0, screenshotMs: 0, robotsMs: 0, inspectMs: 0 };
  const debug: string[] = [];
  const startAllowed = await robotsAllows(target.toString(), allowLoopback, new Map(), robotsPolicy, timings);
  if (!startAllowed) {
    notes.push(`robots.txt disallows ${target.pathname || "/"}.`);
    return emptyReport(target, started, "blocked", notes, "robots.txt disallows the starting path.");
  }
  notes.push("robots.txt was checked for each path the scan visited.");

  const budget = options.totalBudgetMs ?? SCAN_TOTAL_BUDGET_MS;
  const deadline = started + budget;
  const viewports = options.viewports ?? ["desktop", "mobile"];
  const desktopDeadline = viewports.includes("mobile") ? started + Math.floor(budget * SCAN_DESKTOP_SHARE) : deadline;
  const robotsCache = new Map<string, RobotsRules>();
  const platformRef = { value: "generic" as ScanPlatform };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(0, deadline - Date.now()));
  const contexts: BrowserContext[] = [];
  const desktopContexts: BrowserContext[] = [];
  controller.signal.addEventListener("abort", () => {
    for (const context of [...contexts, ...desktopContexts]) void context.close().catch(() => undefined);
  });
  const desktopController = new AbortController();
  const desktopTimer = setTimeout(() => {
    desktopController.abort();
  }, Math.max(0, desktopDeadline - Date.now()));
  let pagesVisited = 0;
  let results: ScanViewportResult[] = [];
  let browser: Browser | undefined;
  try {
    const launchStarted = Date.now();
    browser = await Promise.race([
      launchScanBrowser(),
      new Promise<never>((_, reject) => {
        const fail = () => reject(new Error("Scan ran out of time before the browser started."));
        if (controller.signal.aborted) fail();
        else controller.signal.addEventListener("abort", fail, { once: true });
      }),
    ]);
    timings.launchMs = Date.now() - launchStarted;
    const viewportPages = viewports.map(() => ({ count: 0 }));
    const productUrlRef: { value?: string } = {};
    results = [];
    for (const [index, viewport] of viewports.entries()) {
      const remaining = deadline - Date.now();
      if (viewport === "mobile" && remaining < 800) {
        results.push({
          viewport: "mobile",
          width: 390,
          height: 844,
          status: "inconclusive",
          steps: [],
          issues: [],
          checkoutReached: false,
          skipped: true,
          skipReason: "Mobile was skipped because the scan deadline was reached.",
        });
        continue;
      }
      try {
        const viewportContexts = viewport === "desktop" && viewports.includes("mobile") ? desktopContexts : contexts;
        const viewportWork = runViewport(
          browser,
          target,
          viewport,
          allowLoopback,
          viewport === "desktop" ? desktopDeadline : deadline,
          robotsCache,
          viewportPages[index]!,
          platformRef,
          robotsPolicy,
          viewport === "mobile",
          notes,
          viewport === "desktop" && viewports.includes("mobile") ? desktopController.signal : controller.signal,
          viewportContexts,
          productUrlRef,
          timings,
          debug,
        );
        if (viewport === "desktop" && viewports.includes("mobile")) {
          const capMs = Math.max(1000, desktopDeadline - Date.now() + 2500);
          const raced = await Promise.race([
            viewportWork.then((value) => ({ value })),
            new Promise<{ value?: ScanViewportResult }>((resolve) => {
              setTimeout(() => resolve({}), capMs);
            }),
          ]);
          if (raced.value) {
            results.push(raced.value);
          } else {
            desktopController.abort();
            for (const context of desktopContexts) void context.close().catch(() => undefined);
            const late = await Promise.race([
              viewportWork,
              new Promise<ScanViewportResult>((resolve) => {
                setTimeout(
                  () => resolve(unfinishedViewport("desktop", inconclusiveMessage("Desktop ran out of its time share."))),
                  2000,
                );
              }),
            ]);
            results.push(late);
          }
        } else {
          results.push(await viewportWork);
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : "The viewport scan did not finish.";
        results.push(unfinishedViewport(viewport, inconclusiveMessage(reason)));
      }
    }
    pagesVisited = viewportPages.reduce((sum, item) => sum + item.count, 0);
  } catch (err) {
    const reason = err instanceof Error ? err.message : "The scan did not finish.";
    notes.push(inconclusiveMessage(reason));
    results = viewports.map((viewport) => unfinishedViewport(viewport, inconclusiveMessage(reason)));
  } finally {
    clearTimeout(timer);
    clearTimeout(desktopTimer);
    await Promise.all([...contexts, ...desktopContexts].map((context) => context.close().catch(() => undefined)));
    if (browser) await closeScanBrowser(browser);
  }

  const mobileRan = results.some((result) => result.viewport === "mobile" && !result.skipped && result.steps.length > 0);
  const mobileSkipReason = viewports.includes("mobile") && !mobileRan ? "Mobile did not finish before the scan deadline." : undefined;
  if (mobileSkipReason) notes.push(mobileSkipReason);

  const rawIssues = results.flatMap((r) => r.issues);
  for (const result of results) result.issues = dedupeIssues(result.issues);
  const issues = dedupeIssues(rawIssues);
  const checkoutReached = results.some((r) => r.checkoutReached);
  const blocked = results.some((r) => r.status === "blocked");
  const failed = results.some((r) => r.status === "failed" || r.status === "partial");
  const stopped = results.some((r) => r.status === "stopped");
  const inconclusive = results.some((r) => r.status === "inconclusive" && !r.skipped);
  const timedOut = controller.signal.aborted || Date.now() > deadline;
  if (timedOut) notes.push("The scan returned a partial report because the time budget was reached.");
  const allSteps = results.flatMap((result) => result.steps);
  const recorded = allSteps.reduce((sum, step) => sum + step.durationMs, 0);
  const overhead = Math.max(0, Date.now() - started - recorded);
  notes.push(
    `Overhead outside recorded steps was ${overhead} ms (browser launch ${timings.launchMs} ms, robots ${timings.robotsMs} ms, screenshots ${timings.screenshotMs} ms, page inspection ${timings.inspectMs} ms).`,
  );
  notes.unshift(
    scanOutcomeNote({
      steps: allSteps,
      checkoutReached,
      viewports: results,
    }),
  );
  const dedupedNotes = uniqueNotes(notes);
  notes.length = 0;
  notes.push(...dedupedNotes);

  let status: ScanStatus = "passed";
  if (blocked) status = "blocked";
  else if (failed) status = "failed";
  else if (stopped) status = "stopped";
  else if (timedOut || inconclusive) status = inconclusive && !timedOut ? "inconclusive" : "partial";

  const mobileResult = results.find((r) => r.viewport === "mobile");

  return {
    tool: "CheckoutPulse",
    mode: "quick_scan",
    version: VERSION,
    generatedAt: new Date().toISOString(),
    targetUrl: target.toString(),
    platform: platformRef.value,
    status,
    checkoutReached,
    stoppedBeforeCheckoutSubmit: true,
    pagesVisited,
    durationMs: Date.now() - started,
    viewports: results,
    issues,
    notes,
    debug,
    limitations: [
      "The public scan stops when checkout is reached. It does not fill contact details, apply coupons, or pay.",
      "A full checkout audit requires store-owner authorization and the CLI or Docker runner.",
      "Platform detection and control finding are heuristic on generic stores.",
      "robots.txt is honored. A later policy option can change cart and checkout handling without changing the rest of the scanner.",
    ],
    mobile: {
      ran: Boolean(mobileResult && !mobileResult.skipped),
      status: mobileResult?.status,
      reason: mobileResult?.skipReason ?? (mobileResult ? undefined : mobileSkipReason ?? "Mobile was not requested."),
    },
  };
}

function emptyReport(target: URL, started: number, status: ScanStatus, notes: string[], message: string): QuickScanReport {
  return {
    tool: "CheckoutPulse",
    mode: "quick_scan",
    version: VERSION,
    generatedAt: new Date().toISOString(),
    targetUrl: target.toString(),
    platform: "generic",
    status,
    checkoutReached: false,
    stoppedBeforeCheckoutSubmit: true,
    pagesVisited: 0,
    durationMs: Date.now() - started,
    viewports: [],
    issues: [blockedIssue(message, "all")],
    notes,
    limitations: ["The scan stopped before browsing the store."],
    mobile: { ran: false, reason: "The scan stopped before browsing the store." },
  };
}

export function shapeScanReport(report: QuickScanReport): QuickScanReport {
  return {
    ...report,
    mode: "quick_scan",
    stoppedBeforeCheckoutSubmit: true,
    issues: dedupeIssues(report.issues).map((issue) => ({
      ...issue,
      probableCause: issue.probableCause || "The cause is uncertain from this scan alone.",
      suggestedFix: issue.suggestedFix.length > 0 ? issue.suggestedFix : ["Reproduce the step in a normal browser."],
    })),
  };
}

export function overallScanStatus(input: {
  blocked: boolean;
  failed: boolean;
  stopped: boolean;
  inconclusive: boolean;
  timedOut: boolean;
}): ScanStatus {
  if (input.blocked) return "blocked";
  if (input.failed) return "failed";
  if (input.stopped) return "stopped";
  if (input.inconclusive) return "inconclusive";
  if (input.timedOut) return "partial";
  return "passed";
}
