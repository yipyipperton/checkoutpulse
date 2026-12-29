import type { CheckId, Finding, FindingSeverity, StepId, StepResult, ViewportName } from "../types.js";

let seq = 0;

export function finding(partial: Omit<Finding, "id">): Finding {
  seq += 1;
  return { id: `f${seq}`, ...partial };
}

export function resetFindingSeq(): void {
  seq = 0;
}

const CAUSES: Record<CheckId, { cause: string; next: string[] }> = {
  js_error: {
    cause: "The page threw a JavaScript exception during this step. Checkout scripts may have stopped before totals or payment could finish.",
    next: [
      "Open the screenshot and browser console excerpt for this step.",
      "Reproduce the same path in a normal browser with DevTools open.",
      "Check recent theme, app, or checkout customizations deployed around the failure time.",
    ],
  },
  http_error: {
    cause: "A request returned a 4xx or 5xx status. Cart, shipping, tax, or payment APIs may be unavailable or misconfigured.",
    next: [
      "Inspect the failed URL and status in the evidence list.",
      "Check server logs for that route at the audit timestamp.",
      "Confirm staging credentials and test-mode gateways are enabled.",
    ],
  },
  failed_request: {
    cause: "A network request failed before a response arrived. This can be a timeout, blocked host, or client-side abort.",
    next: [
      "Retry the audit to see whether the failure is transient.",
      "Check CDN, firewall, and third-party script status.",
    ],
  },
  slow_step: {
    cause: "The step finished, or nearly finished, outside the configured time budget. Shoppers on slower devices may abandon here.",
    next: [
      "Compare this step's duration with the budget in the report.",
      "Profile the slow request or third-party tag on this page.",
    ],
  },
  dead_button: {
    cause: "A click did not produce navigation or a DOM change. The control may be unbound, covered, or waiting on a script that never ran.",
    next: [
      "Click the same control manually on desktop and mobile.",
      "Check for overlays, disabled states, or JavaScript errors on click.",
    ],
  },
  missing_shipping: {
    cause: "CheckoutPulse could not read a shipping amount after the shipping step. Rates may have failed to load, or the theme may hide them until a later click.",
    next: [
      "Confirm a shipping method appears after entering a complete address.",
      "Check the shipping provider response in the network evidence.",
    ],
  },
  zero_shipping: {
    cause: "Shipping was read as zero. That can be a real free-shipping rule, or a calculation that never ran.",
    next: [
      "Confirm whether free shipping is expected for this cart and address.",
      "If not, inspect the shipping rate response.",
    ],
  },
  missing_tax: {
    cause: "No tax amount was visible after shipping. Tax may be included in prices, delayed, or missing from the template.",
    next: [
      "Check whether the store displays tax as a separate line.",
      "If tax should appear, inspect the tax calculation request.",
    ],
  },
  zero_tax: {
    cause: "Tax was read as zero. That may be correct for the address, or the tax service may have returned an empty result.",
    next: [
      "Confirm the tax rules for the test address.",
      "Compare the checkout tax line with the cart estimate.",
    ],
  },
  coupon_not_applied: {
    cause: "A coupon was submitted, but the cart or checkout totals did not show a discount. The code may be invalid, or the UI may have reported success without changing the price.",
    next: [
      "Apply the same code manually and watch the total.",
      "Check the coupon API response and any discount line item.",
    ],
  },
  price_mismatch: {
    cause: "The cart total and checkout total do not line up after accounting for shipping, tax, and discounts. One of the two views may be stale or miscalculated.",
    next: [
      "Compare cart and checkout line items side by side.",
      "Look for currency, tax-inclusive pricing, or discount application differences.",
    ],
  },
  captcha_blocker: {
    cause: "A CAPTCHA or bot-protection challenge appeared. CheckoutPulse stops here and does not attempt to bypass it.",
    next: [
      "Complete the challenge manually if you are authorized to test the store.",
      "Use a staging environment with bot protection relaxed for test traffic.",
    ],
  },
  robots_disallow: {
    cause: "robots.txt disallows a path this audit needs. The run stopped to respect that policy.",
    next: [
      "Confirm you are authorized to test the store.",
      "If the owner wants the audit anyway, they can pass --ignore-robots.",
    ],
  },
  step_failure: {
    cause: "The step did not reach its readiness condition before the timeout, or an adapter action threw.",
    next: [
      "Read the step error and screenshot.",
      "Re-run with --headed to watch the same path.",
    ],
  },
};

export function diagnose(
  check: CheckId,
  stepId: StepId,
  viewport: ViewportName,
  message: string,
  evidence: string[],
  severity: FindingSeverity = "error",
): Finding {
  const pack = CAUSES[check];
  return finding({
    check,
    severity,
    stepId,
    viewport,
    message,
    probableCause: pack.cause,
    nextSteps: pack.next,
    evidence,
  });
}

export function diagnoseStepFailure(step: StepResult, viewport: ViewportName): Finding {
  return diagnose(
    "step_failure",
    step.id,
    viewport,
    step.error ?? `${step.name} failed.`,
    [
      step.evidence.url ? `URL: ${step.evidence.url}` : "",
      step.error ?? "",
      ...step.evidence.consoleErrors.map((e) => `Console: ${e.text}`),
      ...step.evidence.httpErrors.map((e) => `HTTP ${e.status} ${e.url}`),
    ].filter(Boolean),
  );
}
