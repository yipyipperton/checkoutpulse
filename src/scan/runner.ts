import type { Browser, Page } from "playwright-core";
import { detectCaptcha } from "../safety/captcha.js";
import { parseRobots, pathAllowed } from "../safety/robots.js";
import { assertPublicScanUrl, fetchPublic } from "../safety/ssrf.js";
import { VERSION } from "../version.js";
import { clickAddToCart, checkoutLooksReached, openCart, openCheckout, selectVariant } from "./actions.js";
import { detectPlatform, findProductUrl } from "./detect.js";
import { attachSsrfGuard, assertPageUrlSafe } from "./guard.js";
import { blockedIssue, inspectVisitedPage, networkIssues, resetScanIssues } from "./inspect.js";
import { launchScanBrowser } from "./launch.js";
import {
  SCAN_MAX_PAGES,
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
  type ScanViewport,
  type ScanViewportResult,
} from "./types.js";

export interface QuickScanOptions {
  url: string;
  allowLoopback?: boolean;
  viewports?: ScanViewport[];
  totalBudgetMs?: number;
}

interface Capture {
  consoleErrors: string[];
  httpErrors: string[];
  failedRequests: string[];
}

function attachCapture(page: Page): Capture {
  const capture: Capture = { consoleErrors: [], httpErrors: [], failedRequests: [] };
  page.on("console", (msg) => {
    if (msg.type() === "error") capture.consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => capture.consoleErrors.push(err.message));
  page.on("requestfailed", (req) => {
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
    const buf = await page.screenshot({ type: "jpeg", quality: 42, fullPage: false });
    return `data:image/jpeg;base64,${buf.toString("base64")}`;
  } catch {
    return undefined;
  }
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
): Promise<boolean> {
  const url = new URL(pageUrl);
  const parsed = await loadRobots(url.origin, allowLoopback, cache);
  if (!parsed) return true;
  return pathAllowed(url.pathname || "/", parsed.rules);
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
): Promise<ScanViewportResult> {
  const size = viewport === "mobile" ? { width: 390, height: 844 } : { width: 1280, height: 800 };
  const context = await browser.newContext({
    viewport: size,
    userAgent: SCAN_USER_AGENT,
  });
  await attachSsrfGuard(context, allowLoopback);
  const page = await context.newPage();
  const capture = attachCapture(page);
  const steps: ScanStep[] = [];
  const issues: ScanViewportResult["issues"] = [];
  let checkoutReached = false;
  let halted = false;

  const runStep = async (id: ScanStepId, action: () => Promise<void>) => {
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
    if (Date.now() > deadline) {
      halted = true;
      steps.push({
        id,
        name: SCAN_STEP_LABELS[id],
        status: "failed",
        durationMs: 0,
        error: "Scan ran out of time before this step.",
        consoleErrors: [],
        httpErrors: [],
        failedRequests: [],
      });
      return;
    }

    const started = Date.now();
    const marks = { c: capture.consoleErrors.length, h: capture.httpErrors.length, f: capture.failedRequests.length };
    let status: ScanStep["status"] = "passed";
    let error: string | undefined;
    try {
      const captcha = await detectCaptcha(page);
      if (captcha) {
        throw Object.assign(new Error("Blocked by bot protection."), { blocked: true });
      }
      await Promise.race([
        action(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`Step timed out after ${SCAN_STEP_TIMEOUT_MS} ms`)), SCAN_STEP_TIMEOUT_MS),
        ),
      ]);
      await assertPageUrlSafe(page, allowLoopback);
      if (page.url() && page.url() !== "about:blank") {
        const allowed = await robotsAllows(page.url(), allowLoopback, robotsCache);
        if (!allowed) {
          throw Object.assign(new Error(`robots.txt disallows ${new URL(page.url()).pathname}.`), { blocked: true });
        }
      }
      const captchaAfter = await detectCaptcha(page);
      if (captchaAfter) {
        throw Object.assign(new Error("Blocked by bot protection."), { blocked: true });
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      status = err && typeof err === "object" && "blocked" in err ? "blocked" : "failed";
      halted = true;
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
      ...networkIssues(id, viewport, sliced.consoleErrors, sliced.httpErrors, sliced.failedRequests, durationMs, SCAN_SLOW_PAGE_MS),
    );
    if (status === "passed") {
      issues.push(...(await inspectVisitedPage(page, id, viewport, allowLoopback)));
    }
    if (status === "blocked") {
      issues.push(blockedIssue(error ?? "Blocked by bot protection.", viewport));
    }
  };

  await runStep("open_store", async () => {
    if (pagesVisited.count >= SCAN_MAX_PAGES) throw new Error("Page visit cap reached.");
    const allowed = await robotsAllows(target.toString(), allowLoopback, robotsCache);
    if (!allowed) throw Object.assign(new Error(`robots.txt disallows ${target.pathname || "/"}.`), { blocked: true });
    await page.goto(target.toString(), { waitUntil: "domcontentloaded", timeout: SCAN_STEP_TIMEOUT_MS });
    pagesVisited.count += 1;
    platformRef.value = await detectPlatform(page, target);
  });

  await runStep("find_product", async () => {
    const productUrl = await findProductUrl(page, target);
    if (!productUrl) throw new Error("Could not find a product link on this store.");
    const next = new URL(productUrl);
    if (!(await robotsAllows(next.toString(), allowLoopback, robotsCache))) {
      throw Object.assign(new Error(`robots.txt disallows ${next.pathname}.`), { blocked: true });
    }
    if (page.url() !== productUrl) {
      if (pagesVisited.count >= SCAN_MAX_PAGES) throw new Error("Page visit cap reached.");
      await page.goto(productUrl, { waitUntil: "domcontentloaded", timeout: SCAN_STEP_TIMEOUT_MS });
      pagesVisited.count += 1;
    }
  });

  await runStep("select_variant", async () => {
    await selectVariant(page, platformRef.value);
  });

  await runStep("add_to_cart", async () => {
    await clickAddToCart(page, platformRef.value);
  });

  await runStep("open_cart", async () => {
    const cartUrl = new URL(platformRef.value === "woocommerce" ? "/cart/" : "/cart", target.origin).toString();
    if (!(await robotsAllows(cartUrl, allowLoopback, robotsCache)) && !(await robotsAllows(new URL("/cart", target.origin).toString(), allowLoopback, robotsCache))) {
      throw Object.assign(new Error("robots.txt disallows the cart path."), { blocked: true });
    }
    if (pagesVisited.count >= SCAN_MAX_PAGES) throw new Error("Page visit cap reached.");
    await openCart(page, target.origin, platformRef.value);
    pagesVisited.count += 1;
  });

  await runStep("open_checkout", async () => {
    const checkoutUrl = new URL("/checkout", target.origin).toString();
    if (!(await robotsAllows(checkoutUrl, allowLoopback, robotsCache))) {
      throw Object.assign(new Error("robots.txt disallows the checkout path."), { blocked: true });
    }
    if (pagesVisited.count >= SCAN_MAX_PAGES) throw new Error("Page visit cap reached.");
    await openCheckout(page, target.origin, platformRef.value);
    pagesVisited.count += 1;
    checkoutReached = await checkoutLooksReached(page);
    if (!checkoutReached) throw new Error("Checkout was not reachable.");
    const submitted = /confirmation|thank.?you|order-received/i.test(page.url());
    if (submitted) throw new Error("The scan stopped because a confirmation page appeared unexpectedly.");
  });

  await context.close();

  const blocked = steps.some((s) => s.status === "blocked");
  const failed = steps.some((s) => s.status === "failed");
  const status: ScanStatus = blocked ? "blocked" : failed ? (steps.some((s) => s.status === "passed") ? "partial" : "failed") : "passed";
  return {
    viewport,
    width: size.width,
    height: size.height,
    status,
    steps,
    issues,
    checkoutReached,
  };
}

export async function runQuickScan(options: QuickScanOptions): Promise<QuickScanReport> {
  resetScanIssues();
  const started = Date.now();
  const allowLoopback = Boolean(options.allowLoopback);
  const target = await assertPublicScanUrl(options.url, { allowLoopback });
  const notes: string[] = [
    "Public quick scan stops on the checkout page. It does not type personal data, submit forms, or place orders.",
  ];

  const startAllowed = await robotsAllows(target.toString(), allowLoopback, new Map());
  if (!startAllowed) {
    notes.push(`robots.txt disallows ${target.pathname || "/"}.`);
    return emptyReport(target, started, "blocked", notes, "robots.txt disallows the starting path.");
  }
  notes.push("robots.txt was checked for each path the scan visited.");

  const budget = options.totalBudgetMs ?? SCAN_TOTAL_BUDGET_MS;
  const deadline = started + budget;
  const viewports = options.viewports ?? ["desktop", "mobile"];
  const robotsCache = new Map<string, RobotsRules>();
  const pagesVisited = { count: 0 };
  const platformRef = { value: "generic" as ScanPlatform };
  const browser = await launchScanBrowser();
  const results: ScanViewportResult[] = [];
  try {
    for (const viewport of viewports) {
      if (Date.now() > deadline - 8_000 && results.length > 0) {
        notes.push(`Skipped the ${viewport} pass because the time budget was nearly exhausted.`);
        break;
      }
      results.push(await runViewport(browser, target, viewport, allowLoopback, deadline, robotsCache, pagesVisited, platformRef));
    }
  } finally {
    await browser.close();
  }

  const issues = results.flatMap((r) => r.issues);
  const checkoutReached = results.some((r) => r.checkoutReached);
  const blocked = results.some((r) => r.status === "blocked");
  const failed = results.some((r) => r.status === "failed" || r.status === "partial");
  const timedOut = Date.now() > deadline;
  if (timedOut) notes.push("The scan returned a partial report because the time budget was reached.");

  return {
    tool: "CheckoutPulse",
    mode: "quick_scan",
    version: VERSION,
    generatedAt: new Date().toISOString(),
    targetUrl: target.toString(),
    platform: platformRef.value,
    status: blocked ? "blocked" : timedOut ? "partial" : failed ? "failed" : "passed",
    checkoutReached,
    stoppedBeforeCheckoutSubmit: true,
    pagesVisited: pagesVisited.count,
    durationMs: Date.now() - started,
    viewports: results,
    issues,
    notes,
    limitations: [
      "The public scan stops when checkout is reached. It does not fill contact details, apply coupons, or pay.",
      "A full checkout audit requires store-owner authorization and the CLI or Docker runner.",
      "Platform detection and control finding are heuristic on generic stores.",
    ],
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
  };
}

export function shapeScanReport(report: QuickScanReport): QuickScanReport {
  return {
    ...report,
    mode: "quick_scan",
    stoppedBeforeCheckoutSubmit: true,
    issues: report.issues.map((issue) => ({
      ...issue,
      probableCause: issue.probableCause || "The cause is uncertain from this scan alone.",
      suggestedFix: issue.suggestedFix.length > 0 ? issue.suggestedFix : ["Reproduce the step in a normal browser."],
    })),
  };
}
