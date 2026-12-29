export type ViewportName = "desktop" | "mobile";

export type AdapterId = "fixture" | "shopify" | "woocommerce" | "generic";

export type StepId =
  | "land_product"
  | "select_variant"
  | "add_to_cart"
  | "open_cart"
  | "apply_coupon"
  | "start_checkout"
  | "fill_contact_shipping"
  | "check_shipping_tax"
  | "pay"
  | "confirmation";

export type StepStatus = "passed" | "failed" | "skipped" | "blocked";

export type FindingSeverity = "error" | "warning" | "info";

export type CheckId =
  | "js_error"
  | "http_error"
  | "failed_request"
  | "slow_step"
  | "dead_button"
  | "missing_shipping"
  | "zero_shipping"
  | "missing_tax"
  | "zero_tax"
  | "coupon_not_applied"
  | "price_mismatch"
  | "captcha_blocker"
  | "robots_disallow"
  | "step_failure";

export interface ViewportSpec {
  name: ViewportName;
  width: number;
  height: number;
}

export interface StepBudget {
  timeoutMs: number;
  slowMs: number;
  retries: number;
}

export interface AuditConfig {
  url: string;
  adapter: AdapterId | "auto";
  authorized: boolean;
  respectRobots: boolean;
  coupon?: string;
  outDir: string;
  headed: boolean;
  viewports: ViewportName[];
  budgets: Partial<Record<StepId, Partial<StepBudget>>>;
  rateLimitMs: number;
  recordTrace: boolean;
  recordVideo: boolean;
  productPath?: string;
  testCard: TestCard;
}

export interface TestCard {
  number: string;
  expiry: string;
  cvc: string;
  name: string;
}

export interface NetworkFailure {
  url: string;
  method: string;
  status?: number;
  errorText?: string;
  resourceType: string;
}

export interface ConsoleIssue {
  type: string;
  text: string;
  location?: string;
}

export interface StepEvidence {
  screenshotRel?: string;
  screenshotDataUri?: string;
  consoleErrors: ConsoleIssue[];
  failedRequests: NetworkFailure[];
  httpErrors: NetworkFailure[];
  url?: string;
  title?: string;
}

export interface Finding {
  id: string;
  check: CheckId;
  severity: FindingSeverity;
  stepId: StepId;
  viewport: ViewportName;
  message: string;
  probableCause: string;
  nextSteps: string[];
  evidence: string[];
}

export interface StepResult {
  id: StepId;
  name: string;
  status: StepStatus;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  attempts: number;
  timeoutMs: number;
  slowMs: number;
  error?: string;
  evidence: StepEvidence;
  findings: Finding[];
  notes: string[];
}

export interface ViewportRun {
  viewport: ViewportSpec;
  status: "passed" | "failed" | "blocked";
  startedAt: string;
  endedAt: string;
  durationMs: number;
  steps: StepResult[];
  findings: Finding[];
  traceRel?: string;
  videoRel?: string;
  cartTotalCents?: number;
  checkoutTotalCents?: number;
  shippingCents?: number;
  taxCents?: number;
  couponApplied?: boolean;
}

export interface AuditReport {
  tool: "CheckoutPulse";
  version: string;
  generatedAt: string;
  targetUrl: string;
  adapter: AdapterId;
  authorized: boolean;
  status: "passed" | "failed" | "blocked";
  summary: {
    stepsPassed: number;
    stepsFailed: number;
    stepsSkipped: number;
    findings: number;
    errors: number;
    warnings: number;
  };
  viewports: ViewportRun[];
  safety: {
    robotsRespected: boolean;
    robotsNotes: string[];
    paymentPolicy: string;
    captchaPolicy: string;
  };
  limitations: string[];
}

export const DESKTOP_VIEWPORT: ViewportSpec = {
  name: "desktop",
  width: 1280,
  height: 800,
};

export const MOBILE_VIEWPORT: ViewportSpec = {
  name: "mobile",
  width: 390,
  height: 844,
};

export const STEP_ORDER: StepId[] = [
  "land_product",
  "select_variant",
  "add_to_cart",
  "open_cart",
  "apply_coupon",
  "start_checkout",
  "fill_contact_shipping",
  "check_shipping_tax",
  "pay",
  "confirmation",
];

export const STEP_LABELS: Record<StepId, string> = {
  land_product: "Land on product",
  select_variant: "Select variant",
  add_to_cart: "Add to cart",
  open_cart: "Open cart",
  apply_coupon: "Apply coupon",
  start_checkout: "Start checkout",
  fill_contact_shipping: "Fill contact and shipping",
  check_shipping_tax: "Check shipping and tax",
  pay: "Pay with test method",
  confirmation: "Reach confirmation",
};

export const DEFAULT_BUDGETS: Record<StepId, StepBudget> = {
  land_product: { timeoutMs: 15_000, slowMs: 6_000, retries: 2 },
  select_variant: { timeoutMs: 10_000, slowMs: 4_000, retries: 2 },
  add_to_cart: { timeoutMs: 12_000, slowMs: 5_000, retries: 2 },
  open_cart: { timeoutMs: 12_000, slowMs: 5_000, retries: 2 },
  apply_coupon: { timeoutMs: 12_000, slowMs: 5_000, retries: 1 },
  start_checkout: { timeoutMs: 15_000, slowMs: 6_000, retries: 2 },
  fill_contact_shipping: { timeoutMs: 20_000, slowMs: 8_000, retries: 1 },
  check_shipping_tax: { timeoutMs: 15_000, slowMs: 6_000, retries: 1 },
  pay: { timeoutMs: 20_000, slowMs: 8_000, retries: 1 },
  confirmation: { timeoutMs: 20_000, slowMs: 8_000, retries: 1 },
};

export const DEFAULT_TEST_CARD: TestCard = {
  number: "4242424242424242",
  expiry: "12/34",
  cvc: "123",
  name: "CheckoutPulse Test",
};

export const FIXTURE_FAILURE_MODES = [
  "broken_add_to_cart",
  "js_error_checkout",
  "shipping_api_500",
  "coupon_silent_fail",
  "mobile_overlay",
  "slow_payment",
  "price_mismatch",
] as const;

export type FixtureFailureMode = (typeof FIXTURE_FAILURE_MODES)[number];
