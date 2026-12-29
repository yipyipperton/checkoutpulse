import type { Page } from "playwright";
import { diagnose } from "../diagnostics/diagnose.js";
import type {
  CheckId,
  ConsoleIssue,
  Finding,
  NetworkFailure,
  StepId,
  ViewportName,
} from "../types.js";
import type { CheckoutTotals } from "../adapters/types.js";

export function collectStepFindings(opts: {
  stepId: StepId;
  viewport: ViewportName;
  durationMs: number;
  slowMs: number;
  consoleErrors: ConsoleIssue[];
  failedRequests: NetworkFailure[];
  httpErrors: NetworkFailure[];
}): Finding[] {
  const findings: Finding[] = [];
  if (opts.consoleErrors.length > 0) {
    findings.push(
      diagnose(
        "js_error",
        opts.stepId,
        opts.viewport,
        `${opts.consoleErrors.length} JavaScript error(s) appeared during ${opts.stepId}.`,
        opts.consoleErrors.map((e) => e.text),
      ),
    );
  }
  if (opts.httpErrors.length > 0) {
    findings.push(
      diagnose(
        "http_error",
        opts.stepId,
        opts.viewport,
        `${opts.httpErrors.length} HTTP error response(s) during ${opts.stepId}.`,
        opts.httpErrors.map((e) => `${e.status} ${e.method} ${e.url}`),
      ),
    );
  }
  if (opts.failedRequests.length > 0) {
    findings.push(
      diagnose(
        "failed_request",
        opts.stepId,
        opts.viewport,
        `${opts.failedRequests.length} request(s) failed during ${opts.stepId}.`,
        opts.failedRequests.map((e) => `${e.method} ${e.url} ${e.errorText ?? ""}`.trim()),
        "warning",
      ),
    );
  }
  if (opts.durationMs > opts.slowMs) {
    findings.push(
      diagnose(
        "slow_step",
        opts.stepId,
        opts.viewport,
        `Step took ${opts.durationMs} ms, above the ${opts.slowMs} ms budget.`,
        [`durationMs=${opts.durationMs}`, `slowMs=${opts.slowMs}`],
        "warning",
      ),
    );
  }
  return findings;
}

export function shippingTaxFindings(
  totals: CheckoutTotals,
  viewport: ViewportName,
): Finding[] {
  const findings: Finding[] = [];
  if (totals.shippingCents === undefined) {
    findings.push(
      diagnose("missing_shipping", "check_shipping_tax", viewport, "Shipping amount was missing on checkout.", [
        totals.shippingText ?? "no shipping text",
      ]),
    );
  } else if (totals.shippingCents === 0) {
    findings.push(
      diagnose("zero_shipping", "check_shipping_tax", viewport, "Shipping amount was zero.", [String(totals.shippingCents)], "warning"),
    );
  }
  if (totals.taxCents === undefined) {
    findings.push(
      diagnose("missing_tax", "check_shipping_tax", viewport, "Tax amount was missing on checkout.", [totals.taxText ?? "no tax text"]),
    );
  } else if (totals.taxCents === 0) {
    findings.push(
      diagnose("zero_tax", "check_shipping_tax", viewport, "Tax amount was zero.", [String(totals.taxCents)], "warning"),
    );
  }
  return findings;
}

export function couponFinding(
  applied: boolean,
  viewport: ViewportName,
  evidence: string[],
): Finding | undefined {
  if (applied) return undefined;
  return diagnose(
    "coupon_not_applied",
    "apply_coupon",
    viewport,
    "The coupon did not change the cart discount or total.",
    evidence,
  );
}

export function priceMismatchFinding(
  cartTotalCents: number | undefined,
  checkout: CheckoutTotals,
  viewport: ViewportName,
): Finding | undefined {
  if (cartTotalCents === undefined || checkout.totalCents === undefined) return undefined;
  const shipping = checkout.shippingCents ?? 0;
  const tax = checkout.taxCents ?? 0;
  const expected = cartTotalCents + shipping + tax;
  if (Math.abs(expected - checkout.totalCents) <= 1) return undefined;
  return diagnose(
    "price_mismatch",
    "check_shipping_tax",
    viewport,
    `Cart total ${cartTotalCents}¢ plus shipping and tax does not match checkout total ${checkout.totalCents}¢.`,
    [
      `cartTotalCents=${cartTotalCents}`,
      `shippingCents=${shipping}`,
      `taxCents=${tax}`,
      `expectedCheckout=${expected}`,
      `checkoutTotalCents=${checkout.totalCents}`,
    ],
  );
}

export async function detectDeadButton(page: Page, click: () => Promise<void>, timeoutMs = 2500): Promise<boolean> {
  const beforeUrl = page.url();
  const before = await page.evaluate(() => document.body?.innerHTML ?? "");
  await click();
  const changed = await Promise.race([
    page.waitForURL((url) => url.toString() !== beforeUrl, { timeout: timeoutMs }).then(() => true).catch(() => false),
    page
      .waitForFunction((prev) => (document.body?.innerHTML ?? "") !== prev, before, { timeout: timeoutMs })
      .then(() => true)
      .catch(() => false),
  ]);
  return !changed;
}

export function isBlockingCheck(check: CheckId): boolean {
  return check === "captcha_blocker" || check === "robots_disallow";
}
