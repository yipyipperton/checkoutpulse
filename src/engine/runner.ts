import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { resolveAdapter } from "../adapters/registry.js";
import type { CheckoutTotals, StoreAdapter } from "../adapters/types.js";
import {
  collectStepFindings,
  couponFinding,
  priceMismatchFinding,
  shippingTaxFindings,
} from "../checks/index.js";
import { budgetFor } from "../config.js";
import { diagnose, diagnoseStepFailure, resetFindingSeq } from "../diagnostics/diagnose.js";
import { detectCaptcha } from "../safety/captcha.js";
import { assertTestCard } from "../safety/payment.js";
import { RateLimiter } from "../safety/ratelimit.js";
import { checkRobots } from "../safety/robots.js";
import { assertAuthorizedTarget, parseTargetUrl } from "../safety/url.js";
import {
  DESKTOP_VIEWPORT,
  MOBILE_VIEWPORT,
  STEP_LABELS,
  STEP_ORDER,
  type AuditConfig,
  type AuditReport,
  type Finding,
  type StepId,
  type StepResult,
  type ViewportName,
  type ViewportRun,
  type ViewportSpec,
} from "../types.js";
import { VERSION } from "../version.js";
import { attachCapture, markBucket, sliceBucket, startTrace } from "./capture.js";
import { backoff, isTransientError } from "./retry.js";

export interface RunOptions {
  config: AuditConfig;
}

function viewportSpec(name: ViewportName): ViewportSpec {
  return name === "mobile" ? MOBILE_VIEWPORT : DESKTOP_VIEWPORT;
}

async function screenshotStep(page: Page, outDir: string, viewport: ViewportName, stepId: StepId): Promise<{ rel: string; dataUri: string }> {
  const rel = join("screenshots", `${viewport}-${stepId}.png`);
  const abs = join(outDir, rel);
  await mkdir(join(outDir, "screenshots"), { recursive: true });
  const buf = await page.screenshot({ fullPage: true, type: "png" });
  await writeFile(abs, buf);
  return { rel, dataUri: `data:image/png;base64,${buf.toString("base64")}` };
}

async function runOneStep(
  page: Page,
  adapter: StoreAdapter,
  config: AuditConfig,
  target: URL,
  viewport: ViewportName,
  stepId: StepId,
  state: {
    cartTotalCents?: number;
    checkout?: CheckoutTotals;
    couponApplied?: boolean;
  },
  bucket: ReturnType<typeof attachCapture>,
  limiter: RateLimiter,
): Promise<StepResult> {
  const budget = budgetFor(config, stepId);
  const started = Date.now();
  const startedAt = new Date(started).toISOString();
  const marks = markBucket(bucket);
  const notes: string[] = [];
  let attempts = 0;
  let error: string | undefined;
  let status: "passed" | "failed" | "skipped" | "blocked" = "passed";

  const execute = async () => {
    await limiter.wait();
    const captcha = await detectCaptcha(page);
    if (captcha) {
      throw Object.assign(new Error(`CAPTCHA or bot protection detected (${captcha}). CheckoutPulse does not bypass challenges.`), {
        blocker: true,
      });
    }

    switch (stepId) {
      case "land_product": {
        const productUrl = adapter.productUrl(config, target);
        await page.goto(productUrl, { waitUntil: "domcontentloaded", timeout: budget.timeoutMs });
        await page.waitForLoadState("domcontentloaded");
        break;
      }
      case "select_variant": {
        const variant = await adapter.selectVariant(page);
        notes.push(`Selected variant: ${variant}`);
        break;
      }
      case "add_to_cart":
        await adapter.addToCart(page);
        break;
      case "open_cart":
        await adapter.openCart(page, target);
        state.cartTotalCents = await adapter.readCartTotalCents(page);
        if (state.cartTotalCents !== undefined) notes.push(`Cart total cents: ${state.cartTotalCents}`);
        break;
      case "apply_coupon": {
        if (!config.coupon || !adapter.couponSupported()) {
          status = "skipped";
          notes.push("No coupon requested.");
          return;
        }
        const before = await adapter.readCartTotalCents(page);
        await adapter.applyCoupon(page, config.coupon);
        await adapter.openCart(page, target);
        const after = await adapter.readCartTotalCents(page);
        state.cartTotalCents = after ?? state.cartTotalCents;
        const discountVisible = await page.locator("[data-testid='cart-discount']").innerText({ timeout: 2000 }).catch(() => "");
        const applied = (after !== undefined && before !== undefined && after < before) || /\$0\.0*[1-9]|\$[1-9]/.test(discountVisible);
        state.couponApplied = applied;
        if (!applied) {
          throw new Error("Coupon was submitted, but the cart total did not decrease.");
        }
        break;
      }
      case "start_checkout":
        await adapter.startCheckout(page, target);
        break;
      case "fill_contact_shipping":
        await adapter.fillContactAndShipping(page);
        break;
      case "check_shipping_tax": {
        state.checkout = await adapter.readCheckoutTotals(page);
        const findings = shippingTaxFindings(state.checkout, viewport);
        const mismatch = priceMismatchFinding(state.cartTotalCents, state.checkout, viewport);
        if (findings.some((f) => f.severity === "error") || mismatch) {
          const messages = [...findings, mismatch].filter(Boolean).map((f) => f!.message);
          throw new Error(messages.join(" "));
        }
        notes.push(
          `shipping=${state.checkout.shippingCents ?? "missing"} tax=${state.checkout.taxCents ?? "missing"} total=${state.checkout.totalCents ?? "missing"}`,
        );
        break;
      }
      case "pay":
        assertTestCard(config.testCard.number);
        await adapter.payWithTestMethod(page, config);
        break;
      case "confirmation":
        await adapter.waitForConfirmation(page);
        break;
    }
  };

  while (attempts <= budget.retries) {
    attempts += 1;
    try {
      await Promise.race([
        execute(),
        new Promise((_, reject) => setTimeout(() => reject(new Error(`Step timed out after ${budget.timeoutMs} ms`)), budget.timeoutMs)),
      ]);
      const captchaAfter = await detectCaptcha(page);
      if (captchaAfter) {
        throw Object.assign(new Error(`CAPTCHA or bot protection detected (${captchaAfter}). CheckoutPulse does not bypass challenges.`), {
          blocker: true,
        });
      }
      error = undefined;
      break;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      const blocker = Boolean(err && typeof err === "object" && "blocker" in err);
      if (blocker) {
        status = "blocked";
        break;
      }
      if (attempts <= budget.retries && isTransientError(err)) {
        await backoff(attempts);
        continue;
      }
      status = "failed";
      break;
    }
  }

  if (error && status !== "blocked") {
    status = "failed";
  }

  const ended = Date.now();
  const sliced = sliceBucket(bucket, marks);
  let shot: { rel: string; dataUri: string } | undefined;
  try {
    shot = await screenshotStep(page, config.outDir, viewport, stepId);
  } catch {
    notes.push("Screenshot capture failed.");
  }

  const findings = collectStepFindings({
    stepId,
    viewport,
    durationMs: ended - started,
    slowMs: budget.slowMs,
    consoleErrors: sliced.consoleErrors,
    failedRequests: sliced.failedRequests.filter(
      (r) => r.resourceType !== "image" && r.errorText !== "net::ERR_ABORTED",
    ),
    httpErrors: sliced.httpErrors.filter((r) => !r.url.includes("favicon")),
  });

  if (stepId === "apply_coupon" && config.coupon && state.couponApplied === false) {
    const coupon = couponFinding(false, viewport, notes);
    if (coupon) findings.push(coupon);
  }
  if (stepId === "check_shipping_tax" && state.checkout) {
    findings.push(...shippingTaxFindings(state.checkout, viewport));
    const mismatch = priceMismatchFinding(state.cartTotalCents, state.checkout, viewport);
    if (mismatch) findings.push(mismatch);
  }
  if (status === "blocked") {
    findings.push(
      diagnose("captcha_blocker", stepId, viewport, error ?? "Blocked by a challenge.", [page.url()]),
    );
  }

  if (findings.some((f) => f.severity === "error" || f.check === "slow_step") && status === "passed") {
    status = "failed";
    error = error ?? findings.find((f) => f.severity === "error" || f.check === "slow_step")?.message;
  }

  const result: StepResult = {
    id: stepId,
    name: STEP_LABELS[stepId],
    status,
    startedAt,
    endedAt: new Date(ended).toISOString(),
    durationMs: ended - started,
    attempts,
    timeoutMs: budget.timeoutMs,
    slowMs: budget.slowMs,
    error,
    evidence: {
      screenshotRel: shot?.rel,
      screenshotDataUri: shot?.dataUri,
      consoleErrors: sliced.consoleErrors,
      failedRequests: sliced.failedRequests,
      httpErrors: sliced.httpErrors,
      url: page.url(),
      title: await page.title().catch(() => undefined),
    },
    findings,
    notes,
  };

  if (status === "failed" && !result.findings.some((f) => f.check === "step_failure")) {
    result.findings.push(diagnoseStepFailure(result, viewport));
  }

  return result;
}

async function runViewport(
  browser: Browser,
  config: AuditConfig,
  target: URL,
  viewportName: ViewportName,
  robotsNotes: string[],
): Promise<ViewportRun> {
  const spec = viewportSpec(viewportName);
  const started = Date.now();
  const videoDir = join(config.outDir, "video", viewportName);
  await mkdir(videoDir, { recursive: true });

  const context: BrowserContext = await browser.newContext({
    viewport: { width: spec.width, height: spec.height },
    userAgent:
      viewportName === "mobile"
        ? "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1 CheckoutPulse/0.1"
        : "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/161.0.0.0 Safari/537.36 CheckoutPulse/0.1",
    recordVideo: config.recordVideo ? { dir: videoDir, size: { width: spec.width, height: spec.height } } : undefined,
  });
  await startTrace(context, config.recordTrace);
  const page = await context.newPage();
  const bucket = attachCapture(page);
  const limiter = new RateLimiter(config.rateLimitMs);

  await page.goto(target.toString(), { waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => undefined);
  const adapter = await resolveAdapter(config.adapter, page, target);
  robotsNotes.push(`Adapter for ${viewportName}: ${adapter.id}`);
  (config as AuditConfig & { resolvedAdapter?: string }).resolvedAdapter = adapter.id;

  const steps: StepResult[] = [];
  const state: { cartTotalCents?: number; checkout?: CheckoutTotals; couponApplied?: boolean } = {};
  let halted = false;

  for (const stepId of STEP_ORDER) {
    if (halted) {
      steps.push({
        id: stepId,
        name: STEP_LABELS[stepId],
        status: "skipped",
        startedAt: new Date().toISOString(),
        endedAt: new Date().toISOString(),
        durationMs: 0,
        attempts: 0,
        timeoutMs: budgetFor(config, stepId).timeoutMs,
        slowMs: budgetFor(config, stepId).slowMs,
        evidence: { consoleErrors: [], failedRequests: [], httpErrors: [] },
        findings: [],
        notes: ["Skipped because an earlier step failed."],
      });
      continue;
    }
    if (stepId === "apply_coupon" && !config.coupon) {
      steps.push({
        id: stepId,
        name: STEP_LABELS[stepId],
        status: "skipped",
        startedAt: new Date().toISOString(),
        endedAt: new Date().toISOString(),
        durationMs: 0,
        attempts: 0,
        timeoutMs: budgetFor(config, stepId).timeoutMs,
        slowMs: budgetFor(config, stepId).slowMs,
        evidence: { consoleErrors: [], failedRequests: [], httpErrors: [] },
        findings: [],
        notes: ["No coupon requested."],
      });
      continue;
    }

    const result = await runOneStep(page, adapter, config, target, viewportName, stepId, state, bucket, limiter);
    steps.push(result);
    if (result.status === "failed" || result.status === "blocked") halted = true;
  }

  let traceRel: string | undefined;
  if (config.recordTrace) {
    traceRel = join("traces", `${viewportName}.zip`);
    await mkdir(join(config.outDir, "traces"), { recursive: true });
    await context.tracing.stop({ path: join(config.outDir, traceRel) });
  }

  const video = page.video();
  await context.close();
  let videoRel: string | undefined;
  if (video) {
    const path = await video.path().catch(() => undefined);
    if (path) videoRel = path.replace(config.outDir + "/", "");
  }

  const findings = steps.flatMap((s) => s.findings);
  const blocked = steps.some((s) => s.status === "blocked");
  const failed = steps.some((s) => s.status === "failed");
  const ended = Date.now();

  return {
    viewport: spec,
    status: blocked ? "blocked" : failed ? "failed" : "passed",
    startedAt: new Date(started).toISOString(),
    endedAt: new Date(ended).toISOString(),
    durationMs: ended - started,
    steps,
    findings,
    traceRel,
    videoRel,
    cartTotalCents: state.cartTotalCents,
    checkoutTotalCents: state.checkout?.totalCents,
    shippingCents: state.checkout?.shippingCents,
    taxCents: state.checkout?.taxCents,
    couponApplied: state.couponApplied,
  };
}

export async function runAudit(config: AuditConfig): Promise<AuditReport> {
  resetFindingSeq();
  const target = assertAuthorizedTarget(config.url, config.authorized);
  const parsed = parseTargetUrl(config.url);
  await mkdir(config.outDir, { recursive: true });

  const robotsNotes: string[] = [];
  if (config.respectRobots && !parsed.isLocalFixture) {
    const decision = await checkRobots(target, ["/", "/cart", "/checkout", target.pathname]);
    robotsNotes.push(...decision.notes);
    if (!decision.allowed) {
      const report = emptyBlockedReport(config, target, robotsNotes, decision.notes.join(" "));
      return report;
    }
  } else if (parsed.isLocalFixture) {
    robotsNotes.push("Local fixture target: robots.txt is recorded but loopback audits are allowed.");
  } else {
    robotsNotes.push("robots.txt checks were skipped by configuration.");
  }

  const browser = await chromium.launch({ headless: !config.headed });
  const viewports: ViewportRun[] = [];
  try {
    for (const name of config.viewports) {
      viewports.push(await runViewport(browser, config, target, name, robotsNotes));
    }
  } finally {
    await browser.close();
  }

  const steps = viewports.flatMap((v) => v.steps);
  const findings = viewports.flatMap((v) => v.findings);
  const blocked = viewports.some((v) => v.status === "blocked");
  const failed = viewports.some((v) => v.status === "failed");

  return {
    tool: "CheckoutPulse",
    version: VERSION,
    generatedAt: new Date().toISOString(),
    targetUrl: target.toString(),
    adapter: ((config as AuditConfig & { resolvedAdapter?: AuditReport["adapter"] }).resolvedAdapter ??
      (config.adapter === "auto" ? "generic" : config.adapter)) as AuditReport["adapter"],
    authorized: config.authorized || Boolean(parsed.isLocalFixture),
    status: blocked ? "blocked" : failed ? "failed" : "passed",
    summary: {
      stepsPassed: steps.filter((s) => s.status === "passed").length,
      stepsFailed: steps.filter((s) => s.status === "failed" || s.status === "blocked").length,
      stepsSkipped: steps.filter((s) => s.status === "skipped").length,
      findings: findings.length,
      errors: findings.filter((f) => f.severity === "error").length,
      warnings: findings.filter((f) => f.severity === "warning").length,
    },
    viewports,
    safety: {
      robotsRespected: config.respectRobots,
      robotsNotes,
      paymentPolicy: "Only well-known test card numbers are submitted. Real cards are refused.",
      captchaPolicy: "CAPTCHA and bot-protection challenges stop the audit. No bypass is attempted.",
    },
    limitations: [
      "Shopify and WooCommerce adapters are implemented from public storefront patterns and were not run against live merchant stores in this repository's verification.",
      "The generic adapter uses heuristics and may miss custom checkout UIs.",
      "Tax and shipping checks depend on amounts being visible in the page.",
      "The Playwright runner cannot execute on Vercel serverless; use the CLI or Docker image.",
    ],
  };
}

function emptyBlockedReport(config: AuditConfig, target: URL, robotsNotes: string[], message: string): AuditReport {
  const finding: Finding = diagnose("robots_disallow", "land_product", "desktop", message, robotsNotes);
  return {
    tool: "CheckoutPulse",
    version: VERSION,
    generatedAt: new Date().toISOString(),
    targetUrl: target.toString(),
    adapter: config.adapter === "auto" ? "generic" : config.adapter,
    authorized: config.authorized,
    status: "blocked",
    summary: { stepsPassed: 0, stepsFailed: 0, stepsSkipped: 0, findings: 1, errors: 1, warnings: 0 },
    viewports: [],
    safety: {
      robotsRespected: true,
      robotsNotes,
      paymentPolicy: "Only well-known test card numbers are submitted. Real cards are refused.",
      captchaPolicy: "CAPTCHA and bot-protection challenges stop the audit. No bypass is attempted.",
    },
    limitations: [message],
  };
}
