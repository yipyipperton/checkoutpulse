export const SCAN_USER_AGENT =
  "CheckoutPulse/0.2 (+https://github.com/yipyipperton/checkoutpulse; public quick scan)";

export const SCAN_MAX_PAGES = 8;
export const SCAN_TOTAL_BUDGET_MS = 110_000;
export const SCAN_DESKTOP_SHARE = 0.55;
export const SCAN_PLATFORM_LIMIT_MS = 150_000;
export const SCAN_STEP_TIMEOUT_MS = 7_000;
export const SCAN_NAV_TIMEOUT_MS = 10_000;
export const SCAN_SLOW_PAGE_MS = 6_000;
export const SCAN_SLOT_WAIT_MS = 70_000;
export const MAX_CONCURRENT_SCANS = 2;
export const SCAN_MIN_BUDGET_MS = 70_000;

/** Future policy hook. The public scan currently always honors robots.txt. */
export type RobotsPolicy = "honor";
export const SCAN_ROBOTS_POLICY: RobotsPolicy = "honor";

export const ROBOTS_CART_STOP_MESSAGE =
  "Stopped at the cart: this store's robots.txt asks automated tools not to visit the cart or checkout. Everything up to this point was checked. Store owners can run the full checkout audit with the CLI.";

export const ROBOTS_CHECKOUT_STOP_MESSAGE =
  "Stopped at checkout: this store's robots.txt asks automated tools not to visit checkout. Everything up to this point was checked. Store owners can run the full checkout audit with the CLI.";
