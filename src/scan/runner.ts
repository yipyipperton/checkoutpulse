import type { Browser, BrowserContext, Page } from "playwright-core";
import { detectCaptcha } from "../safety/captcha.js";
import { parseRobots, pathAllowed } from "../safety/robots.js";
import { assertPublicScanUrl, fetchPublic } from "../safety/ssrf.js";
import { VERSION } from "../version.js";
import {
  cartDrawerVisible,
  clickAddToCart,
  checkoutLooksReached,
  gotoWithAbortRetry,
  openCart,
  openCheckout,
  selectVariant,
  shopifyCartItemCount,
  shopifyUiAddToCartReady,
} from "./actions.js";
import { AbortLog, isFailedToLoadResource } from "./abort-log.js";
import { classifyStepError, inconclusiveMessage } from "./classify.js";
import { dismissConsent } from "./consent.js";
import { detectPlatform, findProductUrl } from "./detect.js";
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
import { closeScanBrowser, isServerlessRuntime, launchScanBrowser } from "./launch.js";
import {
  ROBOTS_CART_STOP_MESSAGE,
  ROBOTS_CHECKOUT_STOP_MESSAGE,
  SCAN_MAX_PAGES,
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
    const location = msg.location().url;
    if (location && abortLog.has(location)) return;
    capture.consoleErrors.push(location ? `${text} (${location})` : text);
  });
  page.on("pageerror", (err) => capture.consoleErrors.push(err.stack ? `${err.message}\n${err.stack}` : err.message));
  page.on("requestfailed", (req) => {
    if (abortLog.has(req.url())) return;
    const errorText = req.failure()?.errorText ?? "failed";
    if (errorText === "net::ERR_ABORTED") return;
    capture.failedRequests.push(`${req.method()} ${req.url()} ${errorText}`);
  });
  page.on("response", (res) => {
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

async function screenshotJpeg(page: Page): Promise<string | undefined> {
  try {
    const buf = await page.screenshot({ type: "jpeg", quality: 38, fullPage: false });
    return `data:image/jpeg;base64,${buf.toString("base64")}`;
  } catch {
    return undefined;
  }
}

export async function pageLooksUsable(page: Page): Promise<boolean> {
  return page
    .evaluate(() => {
      if (document.readyState === "loading") return false;
      const body = document.body;
      if (!body) return false;
      const text = (body.innerText || "").replace(/\s+/g, " ").trim();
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

export function scanOutcomeNote(input: {
  steps: ScanStep[];
  checkoutReached: boolean;
  stopped: boolean;
}): string {
  const earlier = input.steps.filter((step) =>
    ["open_store", "find_product", "select_variant", "add_to_cart"].includes(step.id),
  );
  const earlierFailed = earlier.some((step) => step.status === "failed" || step.status === "inconclusive" || step.status === "blocked");
  const add = input.steps.find((step) => step.id === "add_to_cart" && (step.status === "failed" || step.status === "inconclusive"));
  if (add) return "Problem found at add-to-cart.";
  if (input.stopped && earlierFailed) {
    return "Stopped at the cart per robots.txt. An earlier step did not finish.";
  }
  if (input.stopped) return ROBOTS_CART_STOP_MESSAGE;
  if (input.checkoutReached) return "Reached checkout page, stopped before submit.";
  const failed = input.steps.find((step) => step.status === "failed");
  if (failed) return `Problem found at ${failed.name.toLowerCase()}.`;
  return "The scan did not reach checkout.";
}

type RobotsRules = ReturnType<typeof parseRobots> | null;

async function loadRobots(
  origin: string,
  allowLoopback: boolean,
  cache: Map<string, RobotsRules>,
): Promise<RobotsRules> {
  if (cache.has(origin)) return cache.get(origin) ?? null;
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
  }
}

async function robotsAllows(
  pageUrl: string,
  allowLoopback: boolean,
  cache: Map<string, RobotsRules>,
  policy: typeof SCAN_ROBOTS_POLICY = SCAN_ROBOTS_POLICY,
): Promise<boolean> {
  if (policy !== "honor") return true;
  const url = new URL(pageUrl);
  const parsed = await loadRobots(url.origin, allowLoopback, cache);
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

function stepTimeout(id: ScanStepId): number {
  if (id === "open_store" || id === "find_product") return SCAN_NAV_TIMEOUT_MS + 3_000;
  if (id === "open_cart") return 10_000;
  if (id === "add_to_cart") return 12_000;
  return SCAN_STEP_TIMEOUT_MS;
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
  stepLimit?: ScanStepId[],
): Promise<ScanViewportResult> {
  const size = viewport === "mobile" ? { width: 390, height: 844 } : { width: 1280, height: 800 };
  const context = await browser.newContext({
    viewport: size,
    userAgent: SCAN_USER_AGENT,
  });
  contexts.push(context);
  const abortLog = new AbortLog();
  await attachSsrfGuard(context, allowLoopback, target.hostname, abortLog);
  const page = await context.newPage();
  const capture = attachCapture(page, abortLog);
  const steps: ScanStep[] = [];
  const issues: ScanViewportResult["issues"] = [];
  let checkoutReached = false;
  let halted = false;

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
      const error = inconclusiveMessage("Scan ran out of time before this step.");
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
    const timeoutMs = stepTimeout(id);
    try {
      const dismissed = await dismissConsent(page);
      if (dismissed) issues.push(consentIssue(`Dismissed a cookie or consent banner (${dismissed}).`, viewport));
      const captcha = await detectCaptcha(page);
      if (captcha) {
        throw Object.assign(new Error("Blocked by bot protection."), { blocked: true });
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          action(),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(inconclusiveMessage(`Step timed out after ${timeoutMs} ms.`))), timeoutMs);
          }),
          new Promise((_, reject) => {
            if (signal.aborted) {
              reject(new Error(inconclusiveMessage("Scan ran out of time before this step.")));
              return;
            }
            signal.addEventListener(
              "abort",
              () => reject(new Error(inconclusiveMessage("Scan ran out of time before this step."))),
              { once: true },
            );
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
      await assertPageUrlSafe(page, allowLoopback);
      const captchaAfter = await detectCaptcha(page);
      if (captchaAfter) {
        throw Object.assign(new Error("Blocked by bot protection."), { blocked: true });
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      if (err && typeof err === "object" && "blocked" in err) status = "blocked";
      else if (err && typeof err === "object" && "stopped" in err) status = "stopped";
      else status = classifyStepError(error);
      const timedOut = /timed out|ran out of time/i.test(error);
      if (
        timedOut &&
        (id === "open_store" || id === "find_product") &&
        (await pageLooksUsable(page))
      ) {
        status = "passed";
        error = undefined;
      } else if (status === "blocked" || status === "stopped" || status === "failed") {
        halted = true;
      } else if (id === "add_to_cart" || id === "select_variant") {
        halted = true;
      } else if (!(await pageLooksUsable(page)) || id === "open_store") {
        halted = true;
      }
    }

    const sliced = sliceCapture(capture, marks);
    const durationMs = Date.now() - started;
    const step: ScanStep = {
      id,
      name: SCAN_STEP_LABELS[id],
      status,
      durationMs,
      url: page.url(),
      error,
      screenshotJpeg: await screenshotJpeg(page),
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
      issues.push(...(await inspectVisitedPage(page, id, viewport, allowLoopback, abortLog, target.hostname)));
    }
    if (status === "blocked") {
      issues.push(blockedIssue(error ?? "Blocked by bot protection.", viewport));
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
    const allowed = await robotsAllows(target.toString(), allowLoopback, robotsCache, robotsPolicy);
    if (!allowed) throw Object.assign(new Error(`robots.txt disallows ${target.pathname || "/"}.`), { blocked: true });
    await gotoUsable(page, target.toString(), SCAN_NAV_TIMEOUT_MS);
    pagesVisited.count += 1;
    platformRef.value = await detectPlatform(page, target);
  });

  await runStep("find_product", async () => {
    const productUrl = await findProductUrl(page, target, platformRef.value, allowLoopback);
    if (!productUrl) throw new Error(inconclusiveMessage("Could not find a product link on this store."));
    const next = new URL(productUrl);
    if (!(await robotsAllows(next.toString(), allowLoopback, robotsCache, robotsPolicy))) {
      throw Object.assign(new Error(`robots.txt disallows ${next.pathname}.`), { blocked: true });
    }
    if (page.url() !== productUrl) {
      if (pagesVisited.count >= SCAN_MAX_PAGES) throw new Error(inconclusiveMessage("Page visit cap reached."));
      await gotoUsable(page, productUrl, SCAN_NAV_TIMEOUT_MS);
      pagesVisited.count += 1;
    }
  });

  await runStep("select_variant", async () => {
    await selectVariant(page, platformRef.value);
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
      (await robotsAllows(cartPageUrl, allowLoopback, robotsCache, robotsPolicy)) ||
      (await robotsAllows(new URL("/cart", target.origin).toString(), allowLoopback, robotsCache, robotsPolicy));
    const cartJsAllowed = await robotsAllows(cartJsUrl, allowLoopback, robotsCache, robotsPolicy);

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
        const drawer = await cartDrawerVisible(page);
        notes.push(
          drawer
            ? "Cart was confirmed from the cart drawer because robots.txt disallows the cart page."
            : "robots.txt disallows the cart page. The scan relied on the product-page cart count because the cart drawer was not visible.",
        );
      }
      throw Object.assign(new Error(stopMessage), { stopped: true });
    }
    if (pagesVisited.count >= SCAN_MAX_PAGES) throw new Error(inconclusiveMessage("Page visit cap reached."));
    await openCart(page, target.origin, platformRef.value, { cartJsAllowed, cartPageAllowed });
    pagesVisited.count += 1;
  });

  await runStep("open_checkout", async () => {
    const checkoutUrl = new URL("/checkout", target.origin).toString();
    if (!(await robotsAllows(checkoutUrl, allowLoopback, robotsCache, robotsPolicy))) {
      const earlierFailed = steps.some(
        (step) => step.id !== "open_checkout" && step.status !== "passed" && step.status !== "skipped" && step.status !== "stopped",
      );
      const stopMessage = earlierFailed
        ? "Stopped at checkout per robots.txt. An earlier step did not finish."
        : ROBOTS_CHECKOUT_STOP_MESSAGE;
      throw Object.assign(new Error(stopMessage), { stopped: true });
    }
    if (pagesVisited.count >= SCAN_MAX_PAGES) throw new Error(inconclusiveMessage("Page visit cap reached."));
    await openCheckout(page, target.origin, platformRef.value);
    pagesVisited.count += 1;
    checkoutReached = await checkoutLooksReached(page);
    if (!checkoutReached) throw new Error("Checkout was not reachable.");
    const submitted = /confirmation|thank.?you|order-received/i.test(page.url());
    if (submitted) throw new Error("The scan stopped because a confirmation page appeared unexpectedly.");
  });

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

  const startAllowed = await robotsAllows(target.toString(), allowLoopback, new Map(), robotsPolicy);
  if (!startAllowed) {
    notes.push(`robots.txt disallows ${target.pathname || "/"}.`);
    return emptyReport(target, started, "blocked", notes, "robots.txt disallows the starting path.");
  }
  notes.push("robots.txt was checked for each path the scan visited.");

  const budget = options.totalBudgetMs ?? SCAN_TOTAL_BUDGET_MS;
  const deadline = started + budget;
  const viewports = options.viewports ?? ["desktop", "mobile"];
  const robotsCache = new Map<string, RobotsRules>();
  const platformRef = { value: "generic" as ScanPlatform };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(0, deadline - Date.now()));
  const contexts: BrowserContext[] = [];
  controller.signal.addEventListener("abort", () => {
    for (const context of contexts) void context.close().catch(() => undefined);
  });
  let pagesVisited = 0;
  let results: ScanViewportResult[] = [];
  try {
    const browser = await Promise.race([
      launchScanBrowser(),
      new Promise<never>((_, reject) => {
        const fail = () => reject(new Error("Scan ran out of time before the browser started."));
        if (controller.signal.aborted) fail();
        else controller.signal.addEventListener("abort", fail, { once: true });
      }),
    ]);
    const viewportPages = viewports.map(() => ({ count: 0 }));
    results = [];
    for (const [index, viewport] of viewports.entries()) {
      const remaining = deadline - Date.now();
      if (viewport === "mobile" && remaining < 3_000) {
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
        results.push(
          await runViewport(
            browser,
            target,
            viewport,
            allowLoopback,
            deadline,
            robotsCache,
            viewportPages[index]!,
            platformRef,
            robotsPolicy,
            viewport === "mobile",
            notes,
            controller.signal,
            contexts,
          ),
        );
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
    await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
    if (!isServerlessRuntime()) await closeScanBrowser();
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
  notes.unshift(
    scanOutcomeNote({
      steps: allSteps,
      checkoutReached,
      stopped,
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
