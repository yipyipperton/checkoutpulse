import type { Page } from "playwright";
import type { AdapterId, AuditConfig, StepId } from "../types.js";

/**
 * Store adapters translate a checkout flow into page actions.
 *
 * Each adapter is responsible for locating controls and reading totals.
 * The flow engine owns timing, retries, screenshots, and failure attribution.
 * Adapters must not submit real payment details; the engine only provides
 * well-known test card numbers.
 */
export interface StoreAdapter {
  readonly id: AdapterId;
  readonly label: string;
  /** Return true when this adapter is a confident match for the current page or URL. */
  detect(page: Page, url: URL): Promise<boolean>;
  /** Product URL to open first. */
  productUrl(config: AuditConfig, target: URL): string;
  selectVariant(page: Page): Promise<string>;
  addToCart(page: Page): Promise<void>;
  openCart(page: Page, target: URL): Promise<void>;
  applyCoupon(page: Page, code: string): Promise<void>;
  startCheckout(page: Page, target: URL): Promise<void>;
  fillContactAndShipping(page: Page): Promise<void>;
  readCartTotalCents(page: Page): Promise<number | undefined>;
  readCheckoutTotals(page: Page): Promise<CheckoutTotals>;
  payWithTestMethod(page: Page, config: AuditConfig): Promise<void>;
  waitForConfirmation(page: Page): Promise<void>;
  couponSupported(): boolean;
}

export interface CheckoutTotals {
  totalCents?: number;
  shippingCents?: number;
  taxCents?: number;
  discountCents?: number;
  shippingText?: string;
  taxText?: string;
  totalText?: string;
}

export interface AdapterContext {
  adapter: StoreAdapter;
  config: AuditConfig;
  target: URL;
}

export const OPTIONAL_STEPS: StepId[] = ["apply_coupon"];
