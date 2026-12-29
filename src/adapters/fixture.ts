import type { Page } from "playwright";
import type { AuditConfig } from "../types.js";
import { assertTestCard } from "../safety/payment.js";
import { moneyFrom, preserveQuery } from "./helpers.js";
import type { CheckoutTotals, StoreAdapter } from "./types.js";

export const fixtureAdapter: StoreAdapter = {
  id: "fixture",
  label: "Northline Goods fixture",

  async detect(page, url) {
    if (url.hostname === "127.0.0.1" || url.hostname === "localhost") {
      const marker = await page.locator('meta[name="checkoutpulse-fixture"]').count().catch(() => 0);
      if (marker > 0) return true;
      if (url.port === "4173" || url.pathname.includes("aurora-mug")) return true;
    }
    return false;
  },

  productUrl(config, target) {
    if (config.productPath) return preserveQuery(target, config.productPath);
    if (target.pathname.startsWith("/products/")) return target.toString();
    return preserveQuery(target, "/products/aurora-mug");
  },

  async selectVariant(page) {
    const select = page.getByTestId("variant-select");
    await select.waitFor({ state: "visible" });
    await select.selectOption("sand");
    return "sand";
  },

  async addToCart(page) {
    await page.getByTestId("add-to-cart").click();
    const reachedCart = page.waitForURL(/\/cart/, { timeout: 8000 }).then(() => "cart" as const);
    const cartVisible = page.getByTestId("cart-root").waitFor({ state: "visible", timeout: 8000 }).then(() => "cart" as const);
    const failedStatus = page
      .locator("#product-status")
      .filter({ hasText: /could not|unavailable|choose/i })
      .waitFor({ timeout: 8000 })
      .then(() => "failed" as const);
    const outcome = await Promise.any([reachedCart, cartVisible, failedStatus]).catch(() => "timeout" as const);
    if (outcome === "failed") {
      const status = await page.locator("#product-status").innerText({ timeout: 1000 }).catch(() => "Could not add to cart.");
      throw new Error(`Add to cart failed: ${status}`);
    }
    if (!/\/cart/.test(page.url()) && !(await page.getByTestId("cart-root").isVisible().catch(() => false))) {
      throw new Error("Add to cart did not reach the cart or show a confirmation.");
    }
  },

  async openCart(page, target) {
    if (!/\/cart/.test(page.url())) {
      await page.goto(preserveQuery(target, "/cart"), { waitUntil: "domcontentloaded" });
    }
    await page.getByTestId("cart-root").waitFor({ state: "visible" });
    await page.getByTestId("cart-total").waitFor({ state: "visible" });
  },

  async applyCoupon(page, code) {
    await page.getByTestId("coupon-input").fill(code);
    await page.getByTestId("apply-coupon").click();
    await page.getByTestId("coupon-status").waitFor({ state: "visible" });
    await page.waitForFunction(() => {
      const status = document.querySelector("[data-testid='coupon-status']")?.textContent ?? "";
      return status.length > 0;
    }, undefined, { timeout: 8000 });
    await page.getByTestId("cart-total").waitFor({ state: "visible" });
  },

  async startCheckout(page, target) {
    const button = page.getByTestId("checkout-button");
    if (await button.isVisible().catch(() => false)) {
      await button.click();
    } else {
      await page.goto(preserveQuery(target, "/checkout"), { waitUntil: "domcontentloaded" });
    }
    await page.waitForURL(/\/checkout/);
    await page.getByTestId("checkout-form").waitFor({ state: "visible" });
  },

  async fillContactAndShipping(page) {
    await page.locator("#email").fill("buyer@example.test");
    await page.locator("#name").fill("CheckoutPulse Tester");
    await page.locator("#address").fill("100 Market Street");
    await page.locator("#city").fill("Portland");
    await page.locator("#zip").fill("97201");
    await page.getByTestId("calc-shipping").click();
    await page.waitForFunction(() => {
      const status = document.getElementById("shipping-status")?.textContent ?? "";
      return /updated|failed/i.test(status);
    });
    const status = await page.locator("#shipping-status").innerText({ timeout: 2000 });
    if (/failed/i.test(status)) {
      throw new Error("Shipping calculation failed.");
    }
    await page.getByTestId("ship-method").waitFor({ state: "visible" });
    await page.waitForFunction(() => {
      const shipping = document.querySelector("[data-testid='checkout-shipping']")?.textContent ?? "";
      return /\$\d/.test(shipping);
    }, undefined, { timeout: 8000 });
  },

  async readCartTotalCents(page) {
    return moneyFrom(page, ["[data-testid='cart-total']"]);
  },

  async readCheckoutTotals(page): Promise<CheckoutTotals> {
    await page.getByTestId("checkout-summary").waitFor({ state: "visible" });
    const shippingText = await page.getByTestId("checkout-shipping").innerText({ timeout: 3000 });
    const taxText = await page.getByTestId("checkout-tax").innerText({ timeout: 3000 });
    const totalText = await page.getByTestId("checkout-total").innerText({ timeout: 3000 });
    const discountText = await page.getByTestId("checkout-discount").innerText({ timeout: 3000 });
    return {
      shippingText,
      taxText,
      totalText,
      shippingCents: moneyFromText(shippingText),
      taxCents: moneyFromText(taxText),
      totalCents: moneyFromText(totalText),
      discountCents: moneyFromText(discountText),
    };
  },

  async payWithTestMethod(page, config) {
    assertTestCard(config.testCard.number);
    const overlay = page.getByTestId("mobile-overlay");
    if (await overlay.isVisible().catch(() => false)) {
      throw new Error("A mobile overlay is covering the pay button.");
    }
    await page.locator("#card").fill(config.testCard.number);
    await page.locator("#exp").fill(config.testCard.expiry);
    await page.locator("#cvc").fill(config.testCard.cvc);
    await page.getByTestId("pay-button").click();
    await Promise.race([
      page.waitForURL(/\/confirmation/, { timeout: 18_000 }),
      page.locator("#pay-status").filter({ hasText: /fail|reject|error/i }).waitFor({ timeout: 18_000 }),
    ]);
    if (!/\/confirmation/.test(page.url())) {
      const status = await page.locator("#pay-status").innerText({ timeout: 1000 }).catch(() => "");
      throw new Error(status || "Payment did not reach confirmation.");
    }
  },

  async waitForConfirmation(page) {
    await page.getByTestId("confirmation").waitFor({ state: "visible" });
  },

  couponSupported() {
    return true;
  },
};

function moneyFromText(text: string): number | undefined {
  if (!text || text.includes("—")) return undefined;
  const match = text.match(/\$?\s*([0-9]+(?:\.[0-9]{2})?)/);
  if (!match) return undefined;
  return Math.round(Number(match[1]) * 100);
}
