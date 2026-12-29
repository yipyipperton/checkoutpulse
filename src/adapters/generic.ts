import type { AuditConfig } from "../types.js";
import { assertTestCard } from "../safety/payment.js";
import { clickFirst, fillFirst, firstVisible, moneyFrom, preserveQuery } from "./helpers.js";
import type { CheckoutTotals, StoreAdapter } from "./types.js";

/**
 * Heuristic adapter for arbitrary storefronts.
 * It looks for common add-to-cart, cart, and checkout language.
 * Results are best-effort: unusual themes may need a dedicated adapter.
 */
export const genericAdapter: StoreAdapter = {
  id: "generic",
  label: "Generic heuristic",

  async detect() {
    return true;
  },

  productUrl(config, target) {
    if (config.productPath) return preserveQuery(target, config.productPath);
    return target.toString();
  },

  async selectVariant(page) {
    const select = await firstVisible(page, [
      "select[name*='variant' i]",
      "select[name*='option' i]",
      "form select",
      "input[type='radio'][name*='variant' i]",
    ]);
    if (!select) return "default";
    const tag = await select.evaluate((el) => el.tagName.toLowerCase());
    if (tag === "select") {
      const values = await select.locator("option").evaluateAll((opts) =>
        opts.map((o) => (o as HTMLOptionElement).value).filter((v) => v && v !== ""),
      );
      if (values[0]) await select.selectOption(values[0]);
      return values[0] ?? "default";
    }
    await select.check();
    return "radio";
  },

  async addToCart(page) {
    await clickFirst(page, [
      "[data-testid='add-to-cart']",
      "button:has-text('Add to cart')",
      "button:has-text('Add to bag')",
      "button:has-text('Add to basket')",
      "input[value*='Add to cart' i]",
      "button[name='add']",
    ]);
    await page.waitForLoadState("domcontentloaded");
  },

  async openCart(page, target) {
    if (!/cart|bag|basket/i.test(page.url())) {
      const link = await firstVisible(page, [
        "[data-testid='cart-link']",
        "a[href*='/cart']",
        "a:has-text('Cart')",
        "a:has-text('Bag')",
      ]);
      if (link) await link.click();
      else await page.goto(preserveQuery(target, "/cart"), { waitUntil: "domcontentloaded" });
    }
    await page.waitForLoadState("domcontentloaded");
  },

  async applyCoupon(page, code) {
    const filled = await fillFirst(
      page,
      ["[data-testid='coupon-input']", "input[name*='coupon' i]", "input[placeholder*='coupon' i]", "input[name*='discount' i]"],
      code,
    );
    if (!filled) throw new Error("No coupon field was found.");
    await clickFirst(page, [
      "[data-testid='apply-coupon']",
      "button:has-text('Apply')",
      "button:has-text('Apply coupon')",
    ]);
  },

  async startCheckout(page) {
    await clickFirst(page, [
      "[data-testid='checkout-button']",
      "a:has-text('Checkout')",
      "button:has-text('Checkout')",
      "a:has-text('Check out')",
      "button:has-text('Check out')",
      "a[href*='checkout']",
    ]);
    await page.waitForLoadState("domcontentloaded");
  },

  async fillContactAndShipping(page) {
    await fillFirst(page, ["input[type='email']", "input[name*='email' i]", "#email"], "buyer@example.test");
    await fillFirst(page, ["input[name*='name' i]", "input[autocomplete='name']", "#name"], "CheckoutPulse Tester");
    await fillFirst(page, ["input[name*='address' i]", "input[autocomplete='street-address']", "#address"], "100 Market Street");
    await fillFirst(page, ["input[name*='city' i]", "#city"], "Portland");
    await fillFirst(page, ["input[name*='zip' i]", "input[name*='postal' i]", "#zip"], "97201");
    const calc = await firstVisible(page, ["[data-testid='calc-shipping']", "button:has-text('Calculate shipping')", "button:has-text('Continue')"]);
    if (calc) await calc.click();
    await page.waitForLoadState("domcontentloaded");
  },

  async readCartTotalCents(page) {
    return moneyFrom(page, [
      "[data-testid='cart-total']",
      ".cart-total",
      ".order-total",
      "text=/total/i",
    ]);
  },

  async readCheckoutTotals(page): Promise<CheckoutTotals> {
    const shippingText = (await page.locator("[data-testid='checkout-shipping'], text=/shipping/i").first().innerText().catch(() => "")) || "";
    const taxText = (await page.locator("[data-testid='checkout-tax'], text=/tax/i").first().innerText().catch(() => "")) || "";
    const totalText = (await page.locator("[data-testid='checkout-total']").first().innerText().catch(() => "")) || "";
    const { parseMoneyToCents } = await import("../money.js");
    return {
      shippingText,
      taxText,
      totalText,
      shippingCents: parseMoneyToCents(shippingText) ?? (await moneyFrom(page, ["[data-testid='checkout-shipping']"])),
      taxCents: parseMoneyToCents(taxText) ?? (await moneyFrom(page, ["[data-testid='checkout-tax']"])),
      totalCents: parseMoneyToCents(totalText) ?? (await moneyFrom(page, ["[data-testid='checkout-total']", ".order-total"])),
    };
  },

  async payWithTestMethod(page, config: AuditConfig) {
    assertTestCard(config.testCard.number);
    await fillFirst(page, ["#card", "input[name*='card' i]", "input[autocomplete='cc-number']"], config.testCard.number);
    await fillFirst(page, ["#exp", "input[name*='exp' i]", "input[autocomplete='cc-exp']"], config.testCard.expiry);
    await fillFirst(page, ["#cvc", "input[name*='cvc' i]", "input[autocomplete='cc-csc']"], config.testCard.cvc);
    await clickFirst(page, [
      "[data-testid='pay-button']",
      "button:has-text('Pay now')",
      "button:has-text('Place order')",
      "button:has-text('Complete order')",
      "button[type='submit']",
    ]);
  },

  async waitForConfirmation(page) {
    await page.waitForSelector("text=/thank you|order confirmed|order received|confirmation/i", { timeout: 20_000 });
  },

  couponSupported() {
    return true;
  },
};
