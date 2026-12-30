export type ScanPlatform = "shopify" | "woocommerce" | "fixture" | "generic";
export type ScanViewport = "desktop" | "mobile";
export type ScanStepId =
  | "open_store"
  | "find_product"
  | "select_variant"
  | "add_to_cart"
  | "open_cart"
  | "open_checkout";

export type ScanStatus = "passed" | "failed" | "blocked" | "partial" | "stopped" | "inconclusive";
export type ScanStepStatus = "passed" | "failed" | "skipped" | "blocked" | "inconclusive" | "stopped";

export interface ScanIssue {
  id: string;
  check: string;
  severity: "error" | "warning" | "info";
  stepId: ScanStepId | "scan";
  viewport: ScanViewport | "all";
  message: string;
  probableCause: string;
  suggestedFix: string[];
  evidence: string[];
}

export interface ScanStep {
  id: ScanStepId;
  name: string;
  status: ScanStepStatus;
  durationMs: number;
  url?: string;
  error?: string;
  screenshotJpeg?: string;
  consoleErrors: string[];
  httpErrors: string[];
  failedRequests: string[];
}

export interface ScanViewportResult {
  viewport: ScanViewport;
  width: number;
  height: number;
  status: ScanStatus;
  steps: ScanStep[];
  issues: ScanIssue[];
  checkoutReached: boolean;
  skipped?: boolean;
  skipReason?: string;
}

export interface QuickScanReport {
  tool: "CheckoutPulse";
  mode: "quick_scan";
  version: string;
  generatedAt: string;
  targetUrl: string;
  platform: ScanPlatform;
  status: ScanStatus;
  checkoutReached: boolean;
  stoppedBeforeCheckoutSubmit: true;
  pagesVisited: number;
  durationMs: number;
  viewports: ScanViewportResult[];
  issues: ScanIssue[];
  notes: string[];
  debug?: string[];
  limitations: string[];
  mobile?: {
    ran: boolean;
    status?: ScanStatus;
    reason?: string;
  };
}

export const SCAN_STEP_LABELS: Record<ScanStepId, string> = {
  open_store: "Opening store",
  find_product: "Finding a product",
  select_variant: "Selecting a variant",
  add_to_cart: "Adding to cart",
  open_cart: "Opening cart",
  open_checkout: "Opening checkout",
};
